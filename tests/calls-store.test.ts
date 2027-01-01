import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as CallsStoreModule from "../src/lib/calls-store.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import { resourceKey } from "@runelink/sdk";
import type { ChannelCall } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";
import type { PendingRequest } from "./session-fixture.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let calls: typeof CallsStoreModule;
let session: RunelinkSessionModule.RunelinkSession["Service"];
let sessionTag: typeof RunelinkSessionModule.RunelinkSession;

const requests: PendingRequest[] = [];
const ana = fixtures.userRef({ name: "ana", host: "localhost" });
const [host, otherHost] = [ana.host, fixtures.host("localhost:7001")];

function call(n: number, revision: number, onHost = host): ChannelCall {
  return fixtures.channelCall({
    voice_channel_ref: { host: onHost, id: fixtures.uuid(n) },
    revision,
    call: {
      id: fixtures.uuid(100 + n),
      sfu_id: fixtures.uuid(200),
      participants: [],
    },
  });
}

/** The revision of the call shown in each channel. */
function shown(channelCalls: readonly ChannelCall[]) {
  const { callByVoiceChannelKey } = registry.get(calls.callsAtom);
  return channelCalls.map(
    ({ voice_channel_ref }) =>
      callByVoiceChannelKey[resourceKey(voice_channel_ref)]?.revision
  );
}

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      location: { protocol: "http:" },
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    ({ RunelinkSession: sessionTag } = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    ));
    session = controlledSession(requests);
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    authStore = yield* Effect.promise(() => import("../src/lib/auth-store.ts"));
    calls = yield* Effect.promise(() => import("../src/lib/calls-store.ts"));
  })
);

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  requests.length = 0;
  // Signing out and in again resets the store
  for (const account of [null, ana]) {
    registry.set(authStore.authAtom, {
      config: {
        active_account: account,
        accounts: account ? [account] : [],
      },
      authCache: { accounts: {} },
      authError: null,
    });
  }
});

it("keeps the newest version of a call, whatever order they arrive in", () => {
  calls.applyCall(call(1, 2));
  calls.applyCall({ ...call(1, 3), call: null });
  calls.applyCall(call(1, 1));
  assert.deepEqual(shown([call(1, 3)]), [3]);
});

const reply = (revision: number, channelCalls: readonly ChannelCall[]) =>
  ({
    type: "calls_get_all",
    data: { is_available: true, revision, calls: channelCalls },
  }) as const;

it.effect("a fetch replaces its host's calls, except for newer updates", () =>
  Effect.gen(function* () {
    const all = [call(1, 1), call(2, 1), call(3, 1, otherHost), call(4, 9)];
    for (const known of all) calls.applyCall(known);
    const load = yield* Effect.forkScoped(calls.loadCalls(host, []), {
      startImmediately: true,
    });
    // A call that ended while disconnected isn't listed
    requests[0]?.resolve(reply(5, [call(2, 2), call(4, 4)]));
    yield* Fiber.join(load);
    assert.deepEqual(shown(all), [undefined, 2, 1, 9]);
    // Nor does an update from before then bring it back
    calls.applyCall(call(1, 4));
    assert.deepEqual(shown(all), [undefined, 2, 1, 9]);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("the newest fetch wins, whatever order the replies arrive in", () =>
  Effect.gen(function* () {
    const loads = yield* Effect.forEach([1, 2], () =>
      Effect.forkScoped(calls.loadCalls(host, []), { startImmediately: true })
    );
    requests[1]?.resolve(reply(6, [call(1, 6)]));
    requests[0]?.resolve(reply(5, []));
    yield* Effect.forEach(loads, Fiber.join);
    assert.deepEqual(shown([call(1, 6)]), [6]);
  }).pipe(Effect.provideService(sessionTag, session))
);
