import type * as ActiveCallModule from "../src/lib/active-call.ts";
import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import type { UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";
import type { PendingRequest } from "./session-fixture.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let activeCall: typeof ActiveCallModule;

const requests: PendingRequest[] = [];
const ana = fixtures.userRef({ name: "ana", host: "localhost" });
const ben = fixtures.userRef({ name: "ben", host: "localhost" });
const participantId = fixtures.callParticipantId(fixtures.uuid(7));
const channel = {
  id: fixtures.serverChannelId(fixtures.uuid(1)),
  kind: "voice" as const,
  host: ana.host,
  server_id: fixtures.serverId(fixtures.uuid(2)),
  voice_channel_id: fixtures.uuid(3),
  title: "Lounge",
  description: null,
  parent_channel_id: null,
  position: 0,
  created_at: "2026-12-31T12:00:00Z",
  updated_at: "2026-12-31T12:00:00Z",
};

function logIn(account: UserRef): void {
  registry.set(authStore.authAtom, {
    config: { active_account: account, accounts: [ana, ben] },
    authCache: { accounts: {} },
    authError: null,
  });
}

/** What was asked about the call. */
function asked() {
  return requests.map(({ request }) =>
    request.type === "calls" ? request.data.call_request.type : request.type
  );
}

function join(): void {
  const voiceChannel = fixtures.serverChannel(channel);
  assert.ok(voiceChannel.kind === "voice");
  activeCall.joinCall(voiceChannel);
}

const waitUntilAsked = (expected: readonly string[]) =>
  Effect.promise(() =>
    vi.waitFor(() => {
      assert.deepEqual(asked(), expected);
    })
  );

function letIn(): void {
  requests[0].resolve({
    type: "calls",
    data: {
      type: "joined",
      participant_id: participantId,
      join_token: "token",
      sfu_id: fixtures.sfuId(fixtures.uuid(8)),
      call: fixtures.channelCall({
        voice_channel_ref: { host: ana.host, id: channel.voice_channel_id },
        revision: 1,
        call: null,
      }),
    },
  });
}

const runWith =
  (tag: typeof RunelinkSessionModule.RunelinkSession) =>
  (effect: Effect.Effect<void, never, RunelinkSessionModule.RunelinkSession>) =>
    Effect.runFork(
      Effect.provideService(effect, tag, controlledSession(requests))
    );

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      location: { protocol: "http:" },
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    const { RunelinkSession } = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    );
    vi.doMock("../src/lib/runtime.ts", () => ({
      runFork: runWith(RunelinkSession),
    }));
    const callMedia = yield* Effect.promise(
      () => import("../src/lib/call-media.ts")
    );
    vi.doMock("../src/lib/call-media.ts", () => ({
      ...callMedia,
      openMicrophone: Effect.succeed({ enabled: true, readyState: "live" }),
      microphoneLost: () => Effect.never,
      openCallMedia: () =>
        Effect.succeed({
          offer: () => Effect.succeed({ offer: "", receive: {} }),
          accept: () => Effect.void,
          lost: () => Effect.never,
        }),
    }));
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    authStore = yield* Effect.promise(() => import("../src/lib/auth-store.ts"));
    activeCall = yield* Effect.promise(
      () => import("../src/lib/active-call.ts")
    );
  })
);

afterAll(() => {
  vi.doUnmock("../src/lib/runtime.ts");
  vi.doUnmock("../src/lib/call-media.ts");
  vi.unstubAllGlobals();
});

beforeEach(() => {
  logIn(ana);
  activeCall.leaveCall();
  requests.length = 0;
});

const joinAndNegotiate = Effect.gen(function* () {
  join();
  yield* waitUntilAsked(["join"]);
  letIn();
  yield* waitUntilAsked(["join", "negotiate"]);
});

it.effect("gives up its place when the user leaves", () =>
  Effect.gen(function* () {
    yield* joinAndNegotiate;
    activeCall.leaveCall();
    yield* waitUntilAsked(["join", "negotiate", "leave"]);
    const request = requests.at(-1)?.request;
    assert.ok(request?.type === "calls");
    assert.deepEqual(request.data.call_request, {
      type: "leave",
      participant_id: participantId,
    });
  })
);

it.effect("asks nothing about a call as another account", () =>
  Effect.gen(function* () {
    yield* joinAndNegotiate;
    logIn(ben);
    assert.equal(registry.get(activeCall.activeCallAtom), null);
    // Leaving would have been asked before this
    join();
    yield* waitUntilAsked(["join", "negotiate", "join"]);
  })
);
