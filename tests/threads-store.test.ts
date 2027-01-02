import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as PostStartersStoreModule from "../src/lib/post-starters-store.ts";
import type * as ReadPositionsStoreModule from "../src/lib/read-positions-store.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import type * as ServersStoreModule from "../src/lib/servers-store.ts";
import type * as ThreadStateModule from "../src/lib/thread-state.ts";
import type * as ThreadsStoreModule from "../src/lib/threads-store.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import {
  RunelinkNotFoundError,
  resourceKey,
  textChannelRefOf,
} from "@runelink/sdk";
import type { Message, ServerThread } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";
import type { PendingRequest } from "./session-fixture.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let postStarters: typeof PostStartersStoreModule;
let readPositions: typeof ReadPositionsStoreModule;
let servers: typeof ServersStoreModule;
let runelinkSession: typeof RunelinkSessionModule;
let sessionTag: typeof RunelinkSessionModule.RunelinkSession;
let threadState: typeof ThreadStateModule;
let threads: typeof ThreadsStoreModule;
const requests: PendingRequest[] = [];
const session = controlledSession(requests);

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

const started = () => registry.get(threadState.threadByStarterKeyAtom);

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
    postStarters = yield* Effect.promise(
      () => import("../src/lib/post-starters-store.ts")
    );
    readPositions = yield* Effect.promise(
      () => import("../src/lib/read-positions-store.ts")
    );
    servers = yield* Effect.promise(
      () => import("../src/lib/servers-store.ts")
    );
    runelinkSession = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    );
    sessionTag = runelinkSession.RunelinkSession;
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
  requests.length = 0;
  registry.set(authStore.authAtom, {
    config: { active_account: ana, accounts: [ana] },
    authCache: { accounts: {} },
    authError: null,
  });
  registry.set(readPositions.readPositionsAtom, {
    isLoaded: true,
    isReloadNeeded: false,
    summaryByTextChannelKey: {},
    staleByTextChannelKey: {},
  });
  registry.set(threadState.threadsAtom, threadState.initialThreadsState);
  threads.applyThreadUpsert(thread);
});

it("messages keep a thread's count, latest message, and preview", () => {
  const newer = message(2, thread.text_channel_id);
  threads.noteThreadMessage(newer, false);
  assert.equal(stored()?.message_count, 2);
  assert.deepEqual(stored()?.latest_message, {
    id: newer.id,
    created_at: newer.created_at,
  });
  // An edit isn't new
  threads.noteThreadMessage(
    message(2, thread.text_channel_id, { body: "edited", edited_at: at(3) }),
    false
  );
  assert.equal(stored()?.message_count, 2);
  threads.noteThreadMessage(
    message(2, thread.text_channel_id, {
      body: null,
      deleted_at: at(4),
    }),
    false
  );
  assert.equal(stored()?.message_count, 1);
  threads.noteThreadMessage(
    message(0, parentTextChannelId, { body: "Edited starter" }),
    true
  );
  assert.equal(stored()?.starter_preview?.body, "Edited starter");
});

it("threads are looked up by their starters", () => {
  const starterKey = resourceKey(message(0, parentTextChannelId));
  threads.applyThreadUpsert(
    fixtures.thread({
      ...thread,
      id: fixtures.uuid(11),
      starter_message_id: null,
    })
  );
  assert.deepEqual([...started()], [[starterKey, stored()]]);
  threads.noteThreadMessage(message(2, thread.text_channel_id), false);
  assert.equal(started().get(starterKey)?.message_count, 2);
  registry.set(threadState.threadsAtom, threadState.initialThreadsState);
  assert.equal(started().size, 0);
});

it("a reply that predates a message keeps the later count", () => {
  threads.noteThreadMessage(message(2, thread.text_channel_id), false);
  threads.applyThreadUpsert(thread);
  assert.equal(stored()?.message_count, 2);
});

it("messages in threads the user isn't in aren't unread", () => {
  const textChannelRef = textChannelRefOf(thread);
  // Also while positions reload, as on reconnecting
  for (const isLoaded of [true, false]) {
    registry.set(readPositions.readPositionsAtom, {
      isLoaded,
      isReloadNeeded: false,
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
    isReloadNeeded: false,
    summaryByTextChannelKey: {
      [resourceKey(textChannelRef)]: {
        text_channel_ref: textChannelRef,
        channel_id: removed.parent_channel_id,
        thread_id: removed.id,
        read_marks: [],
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
    message(0, parentTextChannelId, { body: null, deleted_at: at(2) }),
    true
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

it.effect(
  "loading a server's threads again lists the channels of those it misses",
  () =>
    Effect.gen(function* () {
      const serverRef = { host, id: thread.server_id };
      const parent = fixtures.serverChannel({
        id: thread.parent_channel_id,
        host,
        server_id: thread.server_id,
        kind: "text",
        text_channel_id: parentTextChannelId,
        title: "general",
        description: null,
        parent_channel_id: null,
        position: 0,
        created_at: at(0),
        updated_at: at(0),
      });
      const server = fixtures.server({
        id: thread.server_id,
        host,
        title: "Server",
        description: null,
        visibility: "public" as const,
        discoverable: true,
        created_at: at(0),
        updated_at: at(0),
      });
      registry.set(servers.serversAtom, {
        serverByKey: { [resourceKey(serverRef)]: server },
        serverWithChannelsByKey: {
          [resourceKey(serverRef)]: { server, channels: [parent] },
        },
      });
      const archived = { ...thread, archived_at: at(2), updated_at: at(2) };
      threads.applyThreadUpsert(archived);
      // In a channel deleted while disconnected
      const orphan = {
        ...thread,
        id: fixtures.threadId(fixtures.uuid(20)),
        parent_channel_id: fixtures.serverChannelId(fixtures.uuid(21)),
        text_channel_id: fixtures.textChannelId(fixtures.uuid(22)),
        starter_message_id: null,
      };
      threads.applyThreadUpsert(orphan);
      // Deleted while disconnected
      const deleted = {
        ...thread,
        id: fixtures.threadId(fixtures.uuid(23)),
        text_channel_id: fixtures.textChannelId(fixtures.uuid(24)),
        starter_message_id: null,
      };
      threads.applyThreadUpsert(deleted);
      const loading = yield* Effect.forkScoped(
        threads.loadServerThreads(serverRef),
        { startImmediately: true }
      );
      requests[0].resolve({ type: "threads_get_by_server", data: [] });
      yield* Effect.yieldNow;
      assert.equal(requests[1]?.request.type, "threads_get_by_channel");
      // Its starter was edited while disconnected
      const current = {
        ...archived,
        starter_preview: {
          author: null,
          profile: null,
          body: "Edited",
          deleted_at: null,
        },
      };
      requests[1].resolve({
        type: "threads_get_by_channel",
        data: { threads: [current], next: null },
      });
      yield* Fiber.join(loading);
      assert.equal(stored()?.starter_preview?.body, "Edited");
      assert.equal(requests.length, 2);
      assert.equal(
        resourceKey(orphan) in
          registry.get(threadState.threadsAtom).threadByKey,
        false
      );
      const isStored = () =>
        resourceKey(deleted) in
        registry.get(threadState.threadsAtom).threadByKey;
      assert.equal(isStored(), false);
      // Nor do replies from before restore it
      threads.applyThreadUpsert(deleted);
      assert.equal(isStored(), false);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "threads deleted from several channels while disconnected are all removed",
  () =>
    Effect.gen(function* () {
      const serverRef = { host, id: thread.server_id };
      const deleted = Array.from({ length: 4 }, (_, n) => ({
        ...thread,
        id: fixtures.threadId(fixtures.uuid(40 + n)),
        parent_channel_id: fixtures.serverChannelId(fixtures.uuid(50 + n)),
        text_channel_id: fixtures.textChannelId(fixtures.uuid(60 + n)),
        starter_message_id: null,
      }));
      const server = fixtures.server({
        id: thread.server_id,
        host,
        title: "Server",
        description: null,
        visibility: "public" as const,
        discoverable: true,
        created_at: at(0),
        updated_at: at(0),
      });
      const channels = deleted.map((each, n) =>
        fixtures.serverChannel({
          id: each.parent_channel_id,
          host,
          server_id: thread.server_id,
          kind: "text",
          text_channel_id: fixtures.textChannelId(fixtures.uuid(70 + n)),
          title: `channel ${n}`,
          description: null,
          parent_channel_id: null,
          position: n,
          created_at: at(0),
          updated_at: at(0),
        })
      );
      registry.set(servers.serversAtom, {
        serverByKey: { [resourceKey(serverRef)]: server },
        serverWithChannelsByKey: {
          [resourceKey(serverRef)]: { server, channels },
        },
      });
      registry.set(threadState.threadsAtom, threadState.initialThreadsState);
      for (const each of deleted) threads.applyThreadUpsert(each);
      const loading = yield* Effect.forkScoped(
        threads.loadServerThreads(serverRef),
        { startImmediately: true }
      );
      requests[0].resolve({ type: "threads_get_by_server", data: [] });
      yield* Effect.yieldNow;
      assert.equal(requests.length, 5);
      for (const pending of requests.slice(1)) {
        pending.resolve({
          type: "threads_get_by_channel",
          data: { threads: [], next: null },
        });
      }
      yield* Fiber.join(loading);
      assert.equal(requests.length, 5);
      assert.deepEqual(registry.get(threadState.threadsAtom).threadByKey, {});
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("a server's threads load and show along with its channels", () =>
  Effect.gen(function* () {
    const serverRef = { host, id: fixtures.serverId(fixtures.uuid(80)) };
    const server = fixtures.server({
      id: serverRef.id,
      host,
      title: "Server",
      description: null,
      visibility: "public" as const,
      discoverable: true,
      created_at: at(0),
      updated_at: at(0),
    });
    const listed = {
      ...thread,
      id: fixtures.threadId(fixtures.uuid(81)),
      server_id: serverRef.id,
    };
    const archived = { ...listed, id: fixtures.threadId(fixtures.uuid(82)) };
    const isLoaded = () => ({
      server:
        resourceKey(serverRef) in
        registry.get(servers.serversAtom).serverWithChannelsByKey,
      thread:
        resourceKey(listed) in
        registry.get(threadState.threadsAtom).threadByKey,
    });
    const pending = (type: string) =>
      requests.filter(({ request }) => request.type === type);
    const loading = yield* Effect.forkScoped(
      threads.loadServerWithThreads(serverRef),
      { startImmediately: true }
    );
    assert.equal(requests.length, 2);
    // For messages that show meanwhile, such as while reconnecting
    const fetching = yield* Effect.forkScoped(
      Effect.forEach(
        [listed, archived],
        (each) => threads.fetchThreadOfStarter(serverRef, each),
        { concurrency: "unbounded" }
      ),
      { startImmediately: true }
    );
    pending("servers_get_with_channels")[0]?.resolve({
      type: "servers_get_with_channels",
      data: { server, channels: [] },
    });
    yield* Effect.yieldNow;
    assert.deepEqual(isLoaded(), { server: false, thread: false });
    assert.equal(pending("threads_get_by_id").length, 0);
    pending("threads_get_by_server")[0]?.resolve({
      type: "threads_get_by_server",
      data: [listed],
    });
    yield* Fiber.join(loading);
    assert.deepEqual(isLoaded(), { server: true, thread: true });
    yield* Effect.yieldNow;
    // Only the one that the server's threads didn't include
    assert.deepEqual(
      pending("threads_get_by_id").map(({ request }) => request),
      [
        {
          type: "threads_get_by_id",
          data: { thread_ref: { host, id: archived.id } },
        },
      ]
    );
    yield* Fiber.interrupt(fetching);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("a server's channels show even if its threads fail to load", () =>
  Effect.gen(function* () {
    const serverRef = { host, id: fixtures.serverId(fixtures.uuid(90)) };
    const loading = yield* Effect.forkScoped(
      threads.loadServerWithThreads(serverRef),
      { startImmediately: true }
    );
    const [threadsRequest, channelsRequest] = requests;
    threadsRequest.reject(new runelinkSession.NotConnectedError());
    channelsRequest.resolve({
      type: "servers_get_with_channels",
      data: {
        server: fixtures.server({
          id: serverRef.id,
          host,
          title: "Server",
          description: null,
          visibility: "public" as const,
          discoverable: true,
          created_at: at(0),
          updated_at: at(0),
        }),
        channels: [],
      },
    });
    yield* Fiber.join(loading);
    assert.ok(
      resourceKey(serverRef) in
        registry.get(servers.serversAtom).serverWithChannelsByKey
    );
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("a message in a thread not loaded yet fetches lists again", () =>
  Effect.gen(function* () {
    const other = fixtures.threadId(fixtures.uuid(30));
    const fetching = yield* Effect.forkScoped(
      threads.fetchThread({ host, id: other }),
      { startImmediately: true }
    );
    threads.noteThreadMessage(
      message(5, fixtures.textChannelId(fixtures.uuid(31))),
      false
    );
    requests[0].resolve({
      type: "threads_get_by_id",
      data: { ...thread, id: other },
    });
    yield* Effect.yieldNow;
    assert.equal(requests.length, 2);
    requests[1].resolve({
      type: "threads_get_by_id",
      data: { ...thread, id: other },
    });
    yield* Fiber.join(fetching);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("checks for missing threads stop on switching accounts", () =>
  Effect.gen(function* () {
    // One more than are checked at a time
    const missing = [0, 1, 2, 3, 4].map((n) =>
      fixtures.thread({ ...thread, id: fixtures.uuid(50 + n) })
    );
    const checking = yield* Effect.forkScoped(
      threads
        .checkMissingThreads(missing)
        .pipe(Effect.provideService(sessionTag, session))
    );
    yield* Effect.yieldNow;
    assert.equal(requests.length, 4);
    const bo = fixtures.userRef({ name: "bo", host: "b.example" });
    registry.set(authStore.authAtom, {
      config: { active_account: bo, accounts: [ana, bo] },
      authCache: { accounts: {} },
      authError: null,
    });
    for (const [index, pending] of requests.entries()) {
      pending.resolve({ type: "threads_get_by_id", data: missing[index] });
    }
    yield* Fiber.join(checking);
    assert.equal(requests.length, 4);
  })
);

it.effect("opening a post shares its starter's prefetch", () =>
  Effect.gen(function* () {
    const starter = message(0, parentTextChannelId);
    const fetchStarter = postStarters.fetchPostStarter(starter);
    const start = Effect.forkScoped(fetchStarter, { startImmediately: true });
    const reply = {
      type: "messages_get_by_id",
      data: { ...starter, asset_urls: [], deferred_asset_urls: [] },
    } as const;

    // A prefetch that stops, such as when the replies fail to load, leaves the
    // starter loading for the opened post
    const prefetch = yield* start;
    const opened = yield* start;
    yield* Fiber.interrupt(prefetch);
    assert.equal(requests.length, 1);
    requests[0].reject(
      new RunelinkNotFoundError({ hostMessage: "Not found", details: null })
    );
    const failure = yield* Fiber.join(opened).pipe(Effect.flip);
    assert.equal(failure._tag, "RunelinkNotFoundError");

    // A failed one loads again, and one that just loaded doesn't
    const retry = yield* start;
    assert.equal(requests.length, 2);
    requests[1].resolve(reply);
    yield* Fiber.join(retry);
    yield* fetchStarter;
    assert.equal(requests.length, 2);
    assert.deepEqual(
      registry.get(postStarters.postStartersAtom)[resourceKey(starter)],
      starter
    );

    // Opening it later refreshes it
    yield* TestClock.adjust("5 seconds");
    const refresh = yield* start;
    assert.equal(requests.length, 3);
    requests[2].resolve(reply);
    yield* Fiber.join(refresh);
  }).pipe(Effect.provideService(sessionTag, session))
);
