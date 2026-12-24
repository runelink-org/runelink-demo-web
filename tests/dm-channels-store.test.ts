import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as DmChannelsStoreModule from "../src/lib/dm-channels-store.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import type {
  DmChannel,
  DmChannelMember,
  DmChannelMembership,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";
import type { PendingRequest } from "./session-fixture.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let dms: typeof DmChannelsStoreModule;
let session: RunelinkSessionModule.RunelinkSession["Service"];
let sessionTag: typeof RunelinkSessionModule.RunelinkSession;

const requests: PendingRequest[] = [];
const storage = new Map<string, string>();
const ana = fixtures.userRef({ name: "ana", host: "localhost" });
const ben = fixtures.userRef({ name: "ben", host: "localhost:7001" });
const at = "2026-11-30T12:00:00Z";

function oneToOne(n: number, createdAt = at): DmChannel {
  return fixtures.dmChannel({
    id: fixtures.uuid(n),
    host: "localhost",
    text_channel_id: fixtures.uuid(100 + n),
    created_at: createdAt,
    updated_at: createdAt,
    kind: "one_to_one",
    user_refs: [ana, ben],
  });
}

function membership(dmChannel: DmChannel): DmChannelMembership {
  return {
    dm_channel: dmChannel,
    user_ref: ana,
    role: "member",
    joined_at: dmChannel.created_at,
    updated_at: dmChannel.created_at,
    synced_at: null,
  };
}

const benMember: DmChannelMember = {
  user: {
    name: ben.name,
    host: ben.host,
    display_name: null,
    role: "user",
    created_at: at,
    updated_at: at,
    synced_at: null,
  },
  role: "member",
  joined_at: at,
  updated_at: at,
};

function replyMemberships(
  request: PendingRequest | undefined,
  data: readonly DmChannelMembership[]
) {
  assert.equal(request?.request.type, "dm_memberships_get_by_user");
  request.resolve({ type: "dm_memberships_get_by_user", data });
}

function dmState() {
  return registry.get(dms.dmChannelsAtom);
}

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      location: { protocol: "http:" },
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    });
    const session$ = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    );
    sessionTag = session$.RunelinkSession;
    // Requests wait until a test settles them.
    session = controlledSession(requests);
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    authStore = yield* Effect.promise(() => import("../src/lib/auth-store.ts"));
    dms = yield* Effect.promise(
      () => import("../src/lib/dm-channels-store.ts")
    );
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

it.effect("a DM list whose fetch saw a change is fetched again", () =>
  Effect.gen(function* () {
    const first = oneToOne(1);
    const second = oneToOne(2);
    const load = yield* Effect.forkScoped(dms.loadDmMemberships, {
      startImmediately: true,
    });
    // A DM the list misses is noted while it loads
    dms.markDmMembershipsStale();
    replyMemberships(requests[0], [membership(first)]);
    yield* Effect.yieldNow;
    replyMemberships(requests[1], [membership(second), membership(first)]);

    const memberships = yield* Fiber.join(load);
    assert.equal(requests.length, 2);
    assert.deepEqual(memberships, [membership(second), membership(first)]);
    assert.equal(dmState().areMembershipsStale, false);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("opening a DM waits for the DMs already loading", () =>
  Effect.gen(function* () {
    const later = oneToOne(1, "2026-11-30T12:00:01Z");
    const primary = oneToOne(2);
    const load = yield* Effect.forkScoped(dms.loadDmMemberships, {
      startImmediately: true,
    });
    const open = yield* Effect.forkScoped(
      dms.openDmChannel({ kind: "one_to_one", user_ref: ben }),
      { startImmediately: true }
    );
    assert.equal(requests.length, 1);
    replyMemberships(requests[0], [membership(later), membership(primary)]);

    yield* Fiber.join(load);
    const opened = yield* Fiber.join(open);
    assert.deepEqual(opened, primary);
    // Neither listed again nor created
    assert.equal(requests.length, 1);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("a DM's members are dropped once the account leaves it", () =>
  Effect.gen(function* () {
    const dmChannel = oneToOne(1);
    const fetch = yield* Effect.forkScoped(dms.fetchDmMembers(dmChannel), {
      startImmediately: true,
    });
    dms.removeDmChannelState(dmChannel);
    const [request] = requests;
    assert.equal(
      request?.request.type,
      "dm_memberships_get_members_by_dm_channel"
    );
    request.resolve({
      type: "dm_memberships_get_members_by_dm_channel",
      data: [benMember],
    });

    const members = yield* Fiber.join(fetch);
    assert.ok(Option.isNone(members));
    // Neither fetched again nor stored
    assert.equal(requests.length, 1);
    assert.deepEqual(dmState().membersByDmChannelKey, {});
    assert.deepEqual(dmState().isLoadingMembersByDmChannelKey, {});
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("concurrent fetches of a DM's members share one listing", () =>
  Effect.gen(function* () {
    const dmChannel = oneToOne(1);
    const first = yield* Effect.forkScoped(dms.fetchDmMembers(dmChannel), {
      startImmediately: true,
    });
    const second = yield* Effect.forkScoped(dms.fetchDmMembers(dmChannel), {
      startImmediately: true,
    });
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(
      request?.request.type,
      "dm_memberships_get_members_by_dm_channel"
    );
    request.resolve({
      type: "dm_memberships_get_members_by_dm_channel",
      data: [benMember],
    });

    const firstMembers = yield* Fiber.join(first);
    const secondMembers = yield* Fiber.join(second);
    assert.deepEqual(firstMembers, Option.some([benMember]));
    assert.deepEqual(secondMembers, Option.some([benMember]));
    assert.equal(requests.length, 1);
  }).pipe(Effect.provideService(sessionTag, session))
);
