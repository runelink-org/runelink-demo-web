import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as ReadPositionsStoreModule from "../src/lib/read-positions-store.ts";
import type * as ThreadStateModule from "../src/lib/thread-state.ts";
import type * as ThreadsStoreModule from "../src/lib/threads-store.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type { Message, ServerThread } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as fixtures from "./fixtures.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let readPositions: typeof ReadPositionsStoreModule;
let threadState: typeof ThreadStateModule;
let threads: typeof ThreadsStoreModule;

const host = fixtures.host("a.example");
const ana = fixtures.userRef({ name: "ana", host: "a.example" });
const parentTextChannelId = fixtures.textChannelId(fixtures.uuid(2));
const at = (n: number) =>
  new Date(Date.UTC(2026, 11, 6, 12, 0, n)).toISOString();

const thread: ServerThread = fixtures.thread({
  id: fixtures.uuid(10),
  host,
  server_id: fixtures.uuid(1),
  parent_channel_id: fixtures.uuid(3),
  text_channel_id: fixtures.uuid(11),
  starter_message_id: fixtures.uuid(100),
  starter_preview: { author: null, body: "Starter", deleted_at: null },
  title: null,
  creator: null,
  archived_at: null,
  message_count: 1,
  latest_message: { id: fixtures.uuid(101), created_at: at(1) },
  created_at: at(0),
  updated_at: at(0),
});

function message(
  n: number,
  textChannelId: string,
  // Decoded, so they may make the message deleted
  changes: Record<string, unknown> = {}
): Message {
  return fixtures.message({
    id: fixtures.uuid(100 + n),
    host,
    text_channel_id: textChannelId,
    author: null,
    reply_to: null,
    reply_preview: null,
    thread_id: null,
    body: "hi",
    deleted_at: null,
    edited_at: null,
    created_at: at(n),
    updated_at: at(n),
    ...changes,
  });
}

const stored = () =>
  registry.get(threadState.threadsAtom).threadByKey[resourceKey(thread)];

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
    readPositions = yield* Effect.promise(
      () => import("../src/lib/read-positions-store.ts")
    );
    threadState = yield* Effect.promise(
      () => import("../src/lib/thread-state.ts")
    );
    threads = yield* Effect.promise(
      () => import("../src/lib/threads-store.ts")
    );
  })
);

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  registry.set(authStore.authAtom, {
    config: { active_account: ana, accounts: [ana] },
    authCache: { accounts: {} },
    authError: null,
  });
  registry.set(readPositions.readPositionsAtom, {
    isLoaded: true,
    summaryByTextChannelKey: {},
    staleByTextChannelKey: {},
  });
  registry.set(threadState.threadsAtom, threadState.initialThreadsState);
  threads.applyThreadUpsert(thread);
});

it("messages keep a thread's count, latest message, and preview", () => {
  const newer = message(2, thread.text_channel_id);
  threads.noteThreadMessage(newer);
  assert.equal(stored()?.message_count, 2);
  assert.deepEqual(stored()?.latest_message, {
    id: newer.id,
    created_at: newer.created_at,
  });
  // An edit isn't new
  threads.noteThreadMessage(
    message(2, thread.text_channel_id, { body: "edited", edited_at: at(3) })
  );
  assert.equal(stored()?.message_count, 2);
  threads.noteThreadMessage(
    message(2, thread.text_channel_id, {
      body: null,
      deleted_at: at(4),
    })
  );
  assert.equal(stored()?.message_count, 1);
  threads.noteThreadMessage(
    message(0, parentTextChannelId, { body: "Edited starter" })
  );
  assert.equal(stored()?.starter_preview?.body, "Edited starter");
});

it("a reply that predates a message keeps the later count", () => {
  threads.noteThreadMessage(message(2, thread.text_channel_id));
  threads.applyThreadUpsert(thread);
  assert.equal(stored()?.message_count, 2);
});

it("messages in threads the user isn't in aren't unread", () => {
  const textChannelRef = textChannelRefOf(thread);
  // Also while positions reload, as on reconnecting
  for (const isLoaded of [true, false]) {
    registry.set(readPositions.readPositionsAtom, {
      isLoaded,
      summaryByTextChannelKey: {},
      staleByTextChannelKey: {},
    });
    assert.equal(
      readPositions.noteMessageForReadPositions(
        message(2, thread.text_channel_id),
        false
      ),
      false
    );
    assert.ok(
      !(
        resourceKey(textChannelRef) in
        registry.get(readPositions.readPositionsAtom).staleByTextChannelKey
      )
    );
  }
});

it("removing a thread drops its read position, for good", () => {
  // Its own thread, since deletion is for good
  const removed = {
    ...thread,
    id: fixtures.threadId(fixtures.uuid(20)),
    text_channel_id: fixtures.textChannelId(fixtures.uuid(21)),
  };
  threads.applyThreadUpsert(removed);
  const textChannelRef = textChannelRefOf(removed);
  registry.set(readPositions.readPositionsAtom, {
    isLoaded: true,
    summaryByTextChannelKey: {
      [resourceKey(textChannelRef)]: {
        text_channel_ref: textChannelRef,
        read_message: removed.latest_message,
        latest_message: removed.latest_message,
        unread_count: 0,
      },
    },
    staleByTextChannelKey: {},
  });
  threads.removeDeletedThread(removed);
  // Nor do replies from before its deletion bring it back
  threads.applyThreadUpsert(removed);
  assert.equal(
    registry.get(threadState.threadsAtom).threadByKey[resourceKey(removed)],
    undefined
  );
  assert.deepEqual(
    registry.get(readPositions.readPositionsAtom).summaryByTextChannelKey,
    {}
  );
});

it("a deleted starter stays deleted", () => {
  threads.noteThreadMessage(
    message(0, parentTextChannelId, { body: null, deleted_at: at(2) })
  );
  // As in a list read before the deletion
  threads.applyThreadUpsert(thread);
  assert.equal(stored()?.starter_preview?.deleted_at, at(2));
});

it("leaving a server doesn't keep its threads from loading again", () => {
  threads.removeThreadsOf({ host, id: thread.server_id });
  assert.equal(stored(), undefined);
  threads.applyThreadUpsert(thread);
  assert.equal(stored()?.id, thread.id);
});
