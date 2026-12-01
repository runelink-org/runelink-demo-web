import assert from "node:assert/strict";
import { it } from "@effect/vitest";
import type { DmChannelMembership } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { fetchUntilCurrent } from "../src/lib/fetch-until-current.ts";
import { upsertDmMembershipEntry } from "../src/lib/membership-utils.ts";
import { newDmChannelFromForm } from "../src/lib/new-dm-channel.ts";
import * as fixtures from "./fixtures.ts";

const ana = fixtures.userRef({ name: "ana", host: "localhost" });
const ben = fixtures.userRef({ name: "ben", host: "localhost:7001" });

function membership(n: number, createdAt: string): DmChannelMembership {
  return {
    dm_channel: fixtures.dmChannel({
      id: fixtures.uuid(n),
      host: "localhost",
      text_channel_id: fixtures.uuid(100 + n),
      created_at: createdAt,
      updated_at: createdAt,
      kind: "group",
    }),
    user_ref: ana,
    role: "member",
    joined_at: createdAt,
    updated_at: createdAt,
    synced_at: null,
  };
}

function ids(memberships: readonly DmChannelMembership[]) {
  return memberships.map(({ dm_channel }) => dm_channel.id);
}

it.effect("a list is fetched again while it changes, up to three times", () =>
  Effect.gen(function* () {
    let generation = 0;
    let fetches = 0;
    const applied: number[] = [];
    const fetch = Effect.sync(() => {
      fetches += 1;
      // A change arrives during every fetch
      generation += 1;
      return fetches;
    });
    const result = yield* fetchUntilCurrent(
      () => generation,
      () => false,
      fetch,
      (n) => {
        applied.push(n);
      }
    );
    assert.deepEqual(result, Option.some(3));
    assert.deepEqual(applied, [3]);
  })
);

it("DMs are listed newest first, as the host lists them", () => {
  const oldest = membership(1, "2026-11-28T12:00:00Z");
  const middle = membership(2, "2026-11-29T12:00:00Z");
  const newest = membership(3, "2026-11-30T12:00:00Z");

  assert.deepEqual(ids(upsertDmMembershipEntry([newest, oldest], middle)), [
    newest.dm_channel.id,
    middle.dm_channel.id,
    oldest.dm_channel.id,
  ]);
  assert.deepEqual(ids(upsertDmMembershipEntry([middle], oldest)), [
    middle.dm_channel.id,
    oldest.dm_channel.id,
  ]);
  assert.deepEqual(ids(upsertDmMembershipEntry([middle], newest)), [
    newest.dm_channel.id,
    middle.dm_channel.id,
  ]);
  // Replacing one keeps its place
  const promoted = { ...middle, role: "admin" as const };
  const replaced = upsertDmMembershipEntry([newest, middle, oldest], promoted);
  assert.deepEqual(ids(replaced), ids([newest, middle, oldest]));
  assert.equal(replaced[1]?.role, "admin");
});

it("a one-to-one DM can't be started with yourself", () => {
  const form = { users: "ana@localhost", title: "" };
  assert.equal(
    newDmChannelFromForm(form, ana),
    "You can't start a DM with yourself."
  );
  assert.deepEqual(newDmChannelFromForm(form, ben), {
    kind: "one_to_one",
    user_ref: ana,
  });
});

it("more than one user starts a group", () => {
  assert.deepEqual(
    newDmChannelFromForm(
      { users: "ana@localhost, ben@localhost:7001", title: " Plans " },
      ana
    ),
    { kind: "group", user_refs: [ana, ben], title: "Plans" }
  );
  // Users entered without a host are on the account's host
  assert.deepEqual(
    newDmChannelFromForm({ users: "ana, ben@localhost:7001", title: "" }, ana),
    { kind: "group", user_refs: [ana, ben] }
  );
  // Only groups have a title
  assert.deepEqual(
    newDmChannelFromForm({ users: "ben@localhost:7001", title: "Plans" }, ana),
    { kind: "one_to_one", user_ref: ben }
  );
});
