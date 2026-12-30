import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as ProfilesStoreModule from "../src/lib/profiles-store.ts";
import type * as RunelinkUpdatesModule from "../src/lib/runelink-updates.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, it, vi } from "@effect/vitest";
import { ProfileIdSchema, resourceKey } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as fixtures from "./fixtures.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let profiles: typeof ProfilesStoreModule;
let updates: typeof RunelinkUpdatesModule;

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    profiles = yield* Effect.promise(
      () => import("../src/lib/profiles-store.ts")
    );
    updates = yield* Effect.promise(
      () => import("../src/lib/runelink-updates.ts")
    );
  }).pipe(Effect.runPromise)
);

afterAll(() => {
  vi.unstubAllGlobals();
});

const time = (n: number) => `2026-01-0${n}T00:00:00Z`;
const host = fixtures.host("a.example");
const serverRef = { host, id: fixtures.serverId(fixtures.uuid(1)) };
const bo = {
  ...fixtures.userRef({ name: "bo", host: "peer.example" }),
  display_name: "Bo",
  role: "user" as const,
  created_at: time(1),
  updated_at: time(1),
  synced_at: null,
};
const profile = (n: number, displayName: string | null, updated = 1) => ({
  id: Schema.decodeSync(ProfileIdSchema)(fixtures.uuid(n)),
  display_name: displayName,
  updated_at: time(updated),
});

const membersWith = (displayName: string | null) => ({
  [resourceKey(serverRef)]: [
    {
      user: bo,
      profile: profile(3, displayName),
      role: "member" as const,
      joined_at: time(1),
      updated_at: time(1),
    },
  ],
});

// The user's name in the server and in another, with a server profile
const shownWith = (displayName: string | null) =>
  [serverRef, { ...serverRef, id: fixtures.serverId(fixtures.uuid(2)) }].map(
    (shownIn) =>
      profiles.shownUserName(
        {
          userByRefKey: { "bo@peer.example": bo },
          membersByServerKey: membersWith(displayName),
        },
        shownIn,
        bo
      )
  );

it("a server profile's name shows in its server, unless it has none", () => {
  assert.deepEqual(shownWith("Captain Bo"), ["Captain Bo", "Bo"]);
  // As with one that only has a bio
  assert.deepEqual(shownWith(null), ["Bo", "Bo"]);
});

it("messages show changes to their profile, whichever arrive first", () => {
  const shown = (embedded: ReturnType<typeof profile>) =>
    profiles.currentProfile(registry.get(profiles.profilesAtom), host, embedded)
      .display_name;
  const update = (changed: ReturnType<typeof profile>) => {
    updates.handleRunelinkUpdate({
      type: "profile_upserted",
      data: { host, server_id: serverRef.id, profile: changed },
    });
  };
  update(profile(4, "Newer", 3));
  update(profile(4, "Older", 2));
  assert.equal(shown(profile(4, "Oldest")), "Newer");
  assert.equal(shown(profile(4, "Newest", 4)), "Newest");
  assert.equal(shown(profile(5, "Another")), "Another");
});
