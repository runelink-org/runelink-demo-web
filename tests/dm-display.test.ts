import assert from "node:assert/strict";
import { it } from "@effect/vitest";
import * as Option from "effect/Option";
import { enteredUserRef } from "../src/lib/account-storage.ts";
import {
  dmChannelDisplay,
  dmChannelName,
  primaryOneToOneDm,
} from "../src/lib/dm-display.ts";
import * as fixtures from "./fixtures.ts";

const ana = fixtures.userRef({ name: "ana", host: "localhost" });
const ben = fixtures.userRef({ name: "ben", host: "localhost:7001" });
const dan = fixtures.userRef({ name: "dan", host: "localhost:7001" });

function oneToOne(
  n: number,
  host: string,
  createdAt: string,
  userRefs: readonly [typeof ana, typeof ana]
) {
  return fixtures.dmChannel({
    id: fixtures.uuid(n),
    host,
    text_channel_id: fixtures.uuid(100 + n),
    created_at: createdAt,
    updated_at: createdAt,
    kind: "one_to_one",
    user_refs: userRefs,
  });
}

function group(title?: string) {
  return fixtures.dmChannel({
    id: fixtures.uuid(2),
    host: "localhost",
    text_channel_id: fixtures.uuid(102),
    created_at: "2026-11-30T12:00:00Z",
    updated_at: "2026-11-30T12:00:00Z",
    kind: "group",
    title,
  });
}

it("one-to-one DMs are named for the other user, and groups for their title", () => {
  const dm = oneToOne(1, "localhost", "2026-11-30T12:00:00Z", [ana, ben]);
  assert.equal(dmChannelName(dm, ana), "ben");
  assert.equal(dmChannelName(dm, ben), "ana");
  assert.equal(dmChannelName(group(), ana), "Group DM");
  assert.equal(dmChannelName(group("Plans"), ana), "Plans");
});

it("untitled groups are named for their other members, admins first and then by name, or for the account alone", () => {
  const at = "2026-11-30T12:00:00Z";
  const member = (user: typeof ana, role: "admin" | "member") =>
    fixtures.dmChannelMember({
      user: {
        ...user,
        role: "user",
        created_at: at,
        updated_at: at,
        synced_at: null,
      },
      role,
      joined_at: at,
      updated_at: at,
    });
  const cy = fixtures.userRef({ name: "Cy", host: "localhost" });
  const members = [
    member(ana, "admin"),
    member(ben, "member"),
    member(dan, "admin"),
    member(cy, "member"),
  ];
  assert.equal(dmChannelName(group(), ana, members), "dan, ben, Cy");
  assert.equal(
    dmChannelName(group(), ana, [member(ana, "admin")]),
    "ana's Group"
  );
  assert.equal(dmChannelName(group("Plans"), ana, members), "Plans");
  assert.equal(dmChannelName(group("  "), ana, members), "dan, ben, Cy");
  // The avatar shows the first two other members
  assert.deepEqual(
    dmChannelDisplay(group("Plans"), ana, members).avatarUsers.map(
      (user) => user.name
    ),
    ["dan", "ben"]
  );
});

it("the primary one-to-one DM is the earliest, then by host and ID", () => {
  const at = "2026-11-30T12:00:00.000001Z";
  const later = oneToOne(1, "localhost", "2026-11-30T12:00:00.000002Z", [
    ana,
    ben,
  ]);
  const otherPair = oneToOne(2, "localhost", "2026-11-29T12:00:00Z", [
    ana,
    dan,
  ]);
  const onPeerHost = oneToOne(3, "localhost:7001", at, [ben, ana]);
  const secondId = oneToOne(5, "localhost", at, [ana, ben]);
  const firstId = oneToOne(4, "localhost", at, [ben, ana]);
  const dms = [later, otherPair, onPeerHost, secondId, firstId];

  assert.equal(primaryOneToOneDm(dms, ana, ben), firstId);
  assert.equal(primaryOneToOneDm(dms, ben, ana), firstId);
  assert.equal(primaryOneToOneDm([later, onPeerHost], ana, ben), onPeerHost);
  assert.equal(primaryOneToOneDm(dms, ben, dan), null);
});

it("users are entered as NAME@HOST", () => {
  assert.deepEqual(enteredUserRef(" Ben@LocalHost:7001 "), Option.some(ben));
  for (const input of ["ben", "@localhost", "ben@", "a@b@c", ""]) {
    assert.ok(Option.isNone(enteredUserRef(input)), input);
  }
});
