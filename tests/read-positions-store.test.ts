import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as ReadPositionsStoreModule from "../src/lib/read-positions-store.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import {
  RunelinkNotFoundError,
  UNREAD_COUNT_LIMIT,
  resourceKey,
} from "@runelink/sdk";
import type { Message, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";
import type { PendingRequest } from "./session-fixture.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let readPositions: typeof ReadPositionsStoreModule;
let sessionTag: typeof RunelinkSessionModule.RunelinkSession;
let NotConnectedError: typeof RunelinkSessionModule.NotConnectedError;
const requests: PendingRequest[] = [];
const session = controlledSession(requests);

const host = fixtures.host("a.example");
const general = { host, id: fixtures.textChannelId(fixtures.uuid(1)) };
const ana = fixtures.userRef({ name: "ana", host: "a.example" });
const bob = fixtures.userRef({ name: "bob", host: "a.example" });

function message(
  n: number,
  author: UserRef,
  changes: Partial<Message> = {}
): Message {
  const at = new Date(Date.UTC(2026, 11, 6, 12, 0, n)).toISOString();
  return fixtures.message({
    id: fixtures.uuid(100 + n),
    host,
    text_channel_id: general.id,
    author: {
      ...author,
      role: "user",
      created_at: at,
      updated_at: at,
      synced_at: null,
    },
    reply_to: null,
    reply_preview: null,
    thread_id: null,
    body: "hi",
    deleted_at: null,
    edited_at: null,
    created_at: at,
    updated_at: at,
    ...changes,
  });
}

const position = ({ id, created_at }: Message) => ({ id, created_at });
// The position of message n from bob
const at = (n: number) => position(message(n, bob));

// Notes a message in a text channel that, if it has no summary, is a DM's or
// a server channel's
const note = (noted: Message, isServerOrDm = true) =>
  readPositions.noteMessageForReadPositions(noted, isServerOrDm);

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      location: { protocol: "http:" },
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    authStore = yield* Effect.promise(() => import("../src/lib/auth-store.ts"));
    ({ RunelinkSession: sessionTag, NotConnectedError } = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    ));
    readPositions = yield* Effect.promise(
      () => import("../src/lib/read-positions-store.ts")
    );
  })
);

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  requests.length = 0;
  registry.set(authStore.authAtom, {
    config: { active_account: ana, accounts: [ana] },
    authCache: { accounts: {} },
    authError: null,
  });
  // Read up to message 1 of 2
  registry.set(readPositions.readPositionsAtom, {
    isLoaded: true,
    isReloadNeeded: false,
    summaryByTextChannelKey: {
      [resourceKey(general)]: {
        text_channel_ref: general,
        channel_id: null,
        thread_id: null,
        read_marks: [],
        read_message: position(message(1, bob)),
        latest_message: position(message(2, bob)),
        unread_count: 1,
      },
    },
    staleByTextChannelKey: {},
  });
});

const summary = () =>
  registry.get(readPositions.readPositionsAtom).summaryByTextChannelKey[
    resourceKey(general)
  ];
const isStale = () =>
  resourceKey(general) in
  registry.get(readPositions.readPositionsAtom).staleByTextChannelKey;

it("new messages from others count as unread, up to the limit", () => {
  note(message(3, bob));
  assert.equal(summary()?.unread_count, 2);
  note(message(4, ana));
  assert.equal(summary()?.unread_count, 2);
  assert.deepEqual(summary()?.latest_message, position(message(4, ana)));
  note(message(4, ana, { body: "x" }));
  assert.equal(summary()?.unread_count, 2);
  for (let n = 5; n < 5 + UNREAD_COUNT_LIMIT; n++) {
    note(message(n, bob));
  }
  assert.equal(summary()?.unread_count, UNREAD_COUNT_LIMIT);
});

it("deleting an unread message fetches the summary again", () => {
  note(message(1, bob, { body: null, deleted_at: "2026-12-06T13:00:00Z" }));
  assert.equal(isStale(), false);
  note(message(2, bob, { body: null, deleted_at: "2026-12-06T13:00:00Z" }));
  assert.equal(isStale(), true);
});

it("read positions only move forward and clear the count when caught up", () => {
  readPositions.applyReadPositions([
    {
      text_channel_ref: general,
      message: position(message(0, bob)),
      marks: [],
    },
  ]);
  assert.deepEqual(summary()?.read_message, position(message(1, bob)));
  readPositions.applyReadPositions([
    {
      text_channel_ref: general,
      message: position(message(2, bob)),
      marks: [],
    },
  ]);
  assert.deepEqual(summary()?.read_message, position(message(2, bob)));
  assert.equal(summary()?.unread_count, 0);
  assert.equal(isStale(), false);
});

it("read positions merge to the later floor and the marks after it, in any order", () => {
  const older = { message: at(2), marks: [at(5), at(3)] };
  const newer = { message: at(4), marks: [at(6)] };
  const merged = { message: at(4), marks: [at(5), at(6)] };
  assert.deepEqual(readPositions.mergeReadPositions(older, newer), merged);
  assert.deepEqual(readPositions.mergeReadPositions(newer, older), merged);
  assert.deepEqual(
    readPositions.mergeReadPositions(
      { message: null, marks: [at(3)] },
      { message: null, marks: [at(1)] }
    ),
    { message: null, marks: [at(1), at(3)] }
  );
  assert.deepEqual(
    readPositions.mergeReadPositions(
      { message: at(4), marks: [at(4)] },
      { message: null, marks: [] }
    ),
    { message: at(4), marks: [] }
  );
  const read = { message: at(2), marks: [at(5)] };
  assert.equal(readPositions.isReadAt(read, at(2)), true);
  assert.equal(readPositions.isReadAt(read, at(3)), false);
  assert.equal(readPositions.isReadAt(read, at(5)), true);
});

it("an older position adds its marks, and a later floor drops those it passes", () => {
  readPositions.applyReadPositions([
    {
      text_channel_ref: general,
      message: position(message(0, bob)),
      marks: [position(message(2, bob))],
    },
  ]);
  assert.deepEqual(summary()?.read_message, position(message(1, bob)));
  assert.deepEqual(summary()?.read_marks, [position(message(2, bob))]);
  readPositions.applyReadPositions([
    {
      text_channel_ref: general,
      message: position(message(2, bob)),
      marks: [],
    },
  ]);
  assert.deepEqual(summary()?.read_marks, []);
});

it.effect(
  "marking one message read keeps the floor and fetches the count after",
  () =>
    Effect.gen(function* () {
      const marked = position(message(2, bob));
      const marking = yield* Effect.forkScoped(
        readPositions.markMessageRead(general, marked),
        { startImmediately: true }
      );
      assert.deepEqual(summary()?.read_marks, [marked]);
      assert.deepEqual(summary()?.read_message, position(message(1, bob)));
      assert.deepEqual(requests[0].request, {
        type: "read_positions_mark",
        data: { message_ref: { host, id: marked.id } },
      });
      requests[0].resolve({
        type: "read_positions_mark",
        data: {
          text_channel_ref: general,
          message: position(message(1, bob)),
          marks: [marked],
        },
      });
      yield* Fiber.join(marking);
      assert.equal(isStale(), true);
      yield* readPositions.markMessageRead(general, marked);
      assert.equal(requests.length, 1);
    }).pipe(Effect.provideService(sessionTag, session))
);

it("a position short of the latest message fetches the summary again", () => {
  note(message(3, bob));
  readPositions.applyReadPositions([
    {
      text_channel_ref: general,
      message: position(message(2, bob)),
      marks: [],
    },
  ]);
  assert.deepEqual(summary()?.read_message, position(message(2, bob)));
  assert.equal(summary()?.unread_count, 2);
  assert.equal(isStale(), true);
});

it("updates while the summaries load fetch their channels again after", () => {
  registry.set(readPositions.readPositionsAtom, {
    ...registry.get(readPositions.readPositionsAtom),
    isLoaded: false,
  });
  note(message(3, bob));
  assert.equal(summary()?.unread_count, 1);
  assert.equal(isStale(), true);
});

it.effect("a host reached while the summaries load has them load again", () =>
  Effect.gen(function* () {
    const loading = yield* Effect.forkScoped(
      readPositions.loadReadPositions(),
      { startImmediately: true }
    );
    // The load may have failed to reach it before
    readPositions.markReadPositionsForReload();
    requests[0].resolve({ type: "read_positions_get_all", data: [] });
    yield* Fiber.join(loading);
    const { isReloadNeeded } = registry.get(readPositions.readPositionsAtom);
    assert.equal(isReloadNeeded, true);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "a refresh stops while every summary loads, leaving its channel stale",
  () =>
    Effect.gen(function* () {
      registry.set(readPositions.readPositionsAtom, {
        ...registry.get(readPositions.readPositionsAtom),
        staleByTextChannelKey: { [resourceKey(general)]: general },
      });
      const refreshing = yield* Effect.forkScoped(
        readPositions.refreshStaleReadPositions(),
        { startImmediately: true }
      );
      yield* Effect.forkScoped(readPositions.loadReadPositions(), {
        startImmediately: true,
      });
      const current = summary();
      requests[0].resolve({
        type: "read_positions_get_by_text_channel",
        data: current,
      });
      yield* Fiber.join(refreshing);
      assert.equal(isStale(), true);
      assert.equal(requests.length, 2);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("a failed mark goes back to the host's position", () =>
  Effect.gen(function* () {
    const marking = yield* Effect.forkScoped(
      readPositions.markRead(general, position(message(2, bob))),
      { startImmediately: true }
    );
    assert.equal(summary()?.unread_count, 0);
    requests[0].reject(new NotConnectedError());
    yield* Fiber.join(marking);
    assert.equal(isStale(), true);
    const refreshing = yield* Effect.forkScoped(
      readPositions.refreshStaleReadPositions(),
      { startImmediately: true }
    );
    const hostSummary = {
      text_channel_ref: general,
      channel_id: null,
      thread_id: null,
      read_marks: [],
      read_message: position(message(1, bob)),
      latest_message: position(message(2, bob)),
      unread_count: 1,
    };
    requests[1].resolve({
      type: "read_positions_get_by_text_channel",
      data: hostSummary,
    });
    yield* Fiber.join(refreshing);
    assert.deepEqual(summary(), hostSummary);
    assert.equal(isStale(), false);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("a refresh keeps a later position and fetches newer messages", () =>
  Effect.gen(function* () {
    registry.set(readPositions.readPositionsAtom, {
      ...registry.get(readPositions.readPositionsAtom),
      staleByTextChannelKey: { [resourceKey(general)]: general },
    });
    const refreshing = yield* Effect.forkScoped(
      readPositions.refreshStaleReadPositions(),
      { startImmediately: true }
    );
    // Arriving while the summary loads
    readPositions.applyReadPositions([
      {
        text_channel_ref: general,
        message: position(message(2, bob)),
        marks: [],
      },
    ]);
    note(message(3, bob));
    requests[0].resolve({
      type: "read_positions_get_by_text_channel",
      data: {
        text_channel_ref: general,
        channel_id: null,
        thread_id: null,
        read_marks: [],
        read_message: position(message(1, bob)),
        latest_message: position(message(2, bob)),
        unread_count: 1,
      },
    });
    // The newer message makes it fetch again, before the first fetch ends
    assert.deepEqual(summary()?.read_message, position(message(2, bob)));
    assert.equal(requests.length, 2);
    const latest = {
      text_channel_ref: general,
      channel_id: null,
      thread_id: null,
      read_marks: [],
      read_message: position(message(2, bob)),
      latest_message: position(message(3, bob)),
      unread_count: 1,
    };
    requests[1].resolve({
      type: "read_positions_get_by_text_channel",
      data: latest,
    });
    yield* Fiber.join(refreshing);
    assert.deepEqual(summary(), latest);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("a mark short of the latest message fetches the count after", () =>
  Effect.gen(function* () {
    note(message(3, bob));
    const marking = yield* Effect.forkScoped(
      readPositions.markRead(general, position(message(2, bob))),
      { startImmediately: true }
    );
    // Not before the host moves the position, or it would count from the old
    assert.equal(isStale(), false);
    requests[0].resolve({
      type: "read_positions_set",
      data: {
        text_channel_ref: general,
        message: position(message(2, bob)),
        marks: [],
      },
    });
    yield* Fiber.join(marking);
    assert.equal(isStale(), true);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("marking a channel without a summary again sends nothing", () =>
  Effect.gen(function* () {
    const random = { host, id: fixtures.textChannelId(fixtures.uuid(2)) };
    const mark = readPositions.markRead(random, position(message(5, bob)));
    yield* Effect.forkScoped(mark, { startImmediately: true });
    yield* Effect.forkScoped(mark, { startImmediately: true });
    assert.equal(requests.length, 1);
  }).pipe(Effect.provideService(sessionTag, session))
);

it("only new messages from others count as new, even without a summary", () => {
  assert.equal(note(message(3, bob)), true);
  assert.equal(note(message(3, bob, { body: "x" })), false);
  assert.equal(note(message(4, ana)), false);
  const edited_at = "2026-12-06T13:00:00Z";
  assert.equal(note(message(5, bob, { edited_at })), false);

  const text_channel_id = fixtures.textChannelId(fixtures.uuid(2));
  assert.equal(note(message(5, bob, { text_channel_id })), true);
  assert.equal(note(message(6, ana, { text_channel_id })), false);
  assert.equal(note(message(5, bob, { text_channel_id, edited_at })), false);
});

it("messages in unknown text channels, as in threads the user isn't in, aren't new", () => {
  // As before the server's threads load
  const text_channel_id = fixtures.textChannelId(fixtures.uuid(4));
  assert.equal(note(message(3, bob, { text_channel_id }), false), false);
});

it.effect(
  "a refresh without a summary fetches again if marked stale meanwhile",
  () =>
    Effect.gen(function* () {
      const thread = { host, id: fixtures.textChannelId(fixtures.uuid(4)) };
      const isStaleThread = () =>
        resourceKey(thread) in
        registry.get(readPositions.readPositionsAtom).staleByTextChannelKey;
      registry.set(readPositions.readPositionsAtom, {
        ...registry.get(readPositions.readPositionsAtom),
        staleByTextChannelKey: { [resourceKey(thread)]: thread },
      });
      const refreshing = yield* Effect.forkScoped(
        readPositions.refreshStaleReadPositions(),
        { startImmediately: true }
      );
      // Marked stale again while it loads
      registry.set(readPositions.readPositionsAtom, {
        ...registry.get(readPositions.readPositionsAtom),
        staleByTextChannelKey: { [resourceKey(thread)]: thread },
      });
      requests[0].reject(
        new RunelinkNotFoundError({ hostMessage: "Not found", details: null })
      );
      yield* Effect.yieldNow;
      assert.equal(requests.length, 2);
      requests[1].reject(
        new RunelinkNotFoundError({ hostMessage: "Not found", details: null })
      );
      yield* Fiber.join(refreshing);
      assert.equal(isStaleThread(), false);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("an update after a removal during a refresh is checked again", () =>
  Effect.gen(function* () {
    const update = {
      text_channel_ref: general,
      message: position(message(1, bob)),
      marks: [],
    };
    registry.set(readPositions.readPositionsAtom, {
      ...registry.get(readPositions.readPositionsAtom),
      staleByTextChannelKey: { [resourceKey(general)]: general },
    });
    const refreshing = yield* Effect.forkScoped(
      readPositions.refreshStaleReadPositions(),
      { startImmediately: true }
    );
    readPositions.removeReadPositions([general]);
    readPositions.applyReadPositions([update]);
    requests[0].reject(
      new RunelinkNotFoundError({ hostMessage: "Not found", details: null })
    );
    yield* Effect.yieldNow;
    assert.equal(requests.length, 2);
    requests[1].reject(
      new RunelinkNotFoundError({ hostMessage: "Not found", details: null })
    );
    yield* Fiber.join(refreshing);
    assert.equal(isStale(), false);
    assert.equal(summary(), undefined);
  }).pipe(Effect.provideService(sessionTag, session))
);
