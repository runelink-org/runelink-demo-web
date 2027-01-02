import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as PostListStoreModule from "../src/lib/post-list-store.ts";
import type * as ReadPositionsStoreModule from "../src/lib/read-positions-store.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import type * as RunelinkUpdatesModule from "../src/lib/runelink-updates.ts";
import type * as ThreadStateModule from "../src/lib/thread-state.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, it, vi } from "@effect/vitest";
import { ProfileIdSchema, resourceKey, textChannelRefOf } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";
import type { PendingRequest } from "./session-fixture.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let postList: typeof PostListStoreModule;
let readPositionsStore: typeof ReadPositionsStoreModule;
let SessionChangedError: typeof RunelinkSessionModule.SessionChangedError;
let sessionTag: typeof RunelinkSessionModule.RunelinkSession;
let threadState: typeof ThreadStateModule;
let updates: typeof RunelinkUpdatesModule;
const requests: PendingRequest[] = [];
const session = controlledSession(requests);

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    postList = yield* Effect.promise(
      () => import("../src/lib/post-list-store.ts")
    );
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    readPositionsStore = yield* Effect.promise(
      () => import("../src/lib/read-positions-store.ts")
    );
    ({ RunelinkSession: sessionTag, SessionChangedError } =
      yield* Effect.promise(() => import("../src/lib/runelink-session.ts")));
    threadState = yield* Effect.promise(
      () => import("../src/lib/thread-state.ts")
    );
    updates = yield* Effect.promise(
      () => import("../src/lib/runelink-updates.ts")
    );
  }).pipe(Effect.runPromise)
);

afterAll(() => {
  vi.unstubAllGlobals();
});

// The hosts' `thread_pages_sort_filter_and_continue` has the same rules
it("creator filters match the parts of names that hosts match", () => {
  const bo = fixtures.userRef({ name: "threads-bo", host: "peer.example" });
  const cases: [
    creator: string,
    matches: (string | null)[],
    exactMatches: (string | null)[],
  ][] = [
    ["S-Bo", [null, "s-bo"], [null, null]],
    ["threads-bo", [null, "threads-bo"], [null, "threads-bo"]],
    ["bo", ["Bo", "bo"], [null, null]],
    ["THE Élan", ["the Élan", null], [null, null]],
    ["bo the élan", ["Bo the Élan", null], ["Bo the Élan", null]],
    ["bo@peer", [null, "bo@peer"], [null, null]],
    [
      "Threads-Bo@peer.example",
      [null, "threads-bo@peer.example"],
      [null, "threads-bo@peer.example"],
    ],
    ["threads-bo@a.example", [null, null], [null, null]],
    ["@peer", [null, "@peer"], [null, null]],
    ["@peer.example", [null, "@peer.example"], [null, "@peer.example"]],
    ["peer.example", [null, null], [null, null]],
  ];
  const shownName = "Bo the Élan";
  for (const [creator, matches, exactMatches] of cases) {
    for (const [isCreatorExact, expected] of [
      [false, matches],
      [true, exactMatches],
    ] as const) {
      const match = postList.creatorMatch(
        { creator, isCreatorExact },
        shownName,
        bo
      );
      assert.deepEqual(
        [
          match.shownName &&
            shownName.slice(match.shownName.start, match.shownName.end),
          match.userRef &&
            `${bo.name}@${bo.host}`.slice(
              match.userRef.start,
              match.userRef.end
            ),
        ],
        expected,
        `${creator}, exact: ${isCreatorExact}`
      );
    }
  }
});

// Of an account that has loaded no one else
const names = { userByRefKey: {}, membersByServerKey: {}, changedByKey: {} };

const time = (n: number) => `2026-01-0${n}T00:00:00Z`;

const host = "a.example";
const channel = {
  host: fixtures.host(host),
  id: fixtures.serverChannelId(fixtures.uuid(1)),
  server_id: fixtures.serverId(fixtures.uuid(2)),
  text_channel_id: fixtures.textChannelId(fixtures.uuid(3)),
};
// Posts 1 to 5, from the oldest to the newest, the same for each test
const posts = [1, 2, 3, 4, 5].map((n) =>
  fixtures.thread({
    id: fixtures.uuid(10 + n),
    host,
    server_id: fixtures.uuid(2),
    parent_channel_id: fixtures.uuid(1),
    text_channel_id: fixtures.uuid(20 + n),
    starter_message_id: fixtures.uuid(30 + n),
    starter_created_at: time(n),
    starter_preview: null,
    title: `Post ${n}`,
    creator: {
      name: "bo",
      host,
      role: "user",
      created_at: time(1),
      updated_at: time(1),
      synced_at: null,
    },
    archived_at: null,
    message_count: 0,
    latest_message: null,
    created_at: time(n),
    updated_at: time(n),
  })
);

const threads = {
  threadByKey: Object.fromEntries(
    posts.map((post) => [resourceKey(post), post])
  ),
};
// With the starter messages of these posts read
const readPositions = (read: number[]) => ({
  isLoaded: true,
  isReloadNeeded: false,
  staleByTextChannelKey: {},
  summaryByTextChannelKey: {
    [resourceKey(textChannelRefOf(channel))]: {
      text_channel_ref: textChannelRefOf(channel),
      channel_id: channel.id,
      thread_id: null,
      read_message: null,
      read_marks: read.map((n) => ({
        id: fixtures.messageId(fixtures.uuid(30 + n)),
        created_at: time(n),
      })),
      latest_message: null,
      unread_count: 5 - read.length,
    },
  },
});

// The posts listed with these read, up to where the pages end
const listedTitles = (
  read: number[],
  next: { after_unread: boolean; after: number } | null,
  isUnreadFirst = true
) => {
  const list = postList.postListOf({}, channel);
  return postList
    .listedPosts(threads, readPositions(read), names, channel, {
      ...list,
      query: { ...list.query, isUnreadFirst },
      isLoaded: true,
      next: next && {
        after_time: time(next.after),
        after_id: posts[next.after - 1].id,
        after_unread: next.after_unread,
      },
    })
    .map((post) => post.title);
};

it("lists unread posts first, up to where its pages end", () => {
  const read = [2, 4, 5];
  assert.deepEqual(listedTitles(read, null), [
    "Post 3",
    "Post 1",
    "Post 5",
    "Post 4",
    "Post 2",
  ]);
  // Every unread post is before the read one that the pages end at
  assert.deepEqual(listedTitles(read, { after_unread: false, after: 4 }), [
    "Post 3",
    "Post 1",
    "Post 5",
    "Post 4",
  ]);
  assert.deepEqual(listedTitles(read, { after_unread: true, after: 3 }), [
    "Post 3",
  ]);
  assert.deepEqual(
    listedTitles(read, { after_unread: false, after: 4 }, false),
    ["Post 5", "Post 4"]
  );
});

it("lists a page that ends at an unread post before read positions load", () => {
  const listed = postList.listedPosts(
    threads,
    { ...readPositions([]), summaryByTextChannelKey: {} },
    names,
    channel,
    {
      ...postList.postListOf({}, channel),
      isLoaded: true,
      next: { after_time: time(4), after_id: posts[3].id, after_unread: true },
    }
  );
  assert.deepEqual(
    listed.map((post) => post.title),
    ["Post 5", "Post 4"]
  );
});

it("finds posts by the name that shows on them, and by username", () => {
  const profile = (n: number, displayName: string) => ({
    id: Schema.decodeSync(ProfileIdSchema)(fixtures.uuid(n)),
    display_name: displayName,
    updated_at: time(1),
  });
  const bo = posts[0].creator;
  assert.ok(bo !== null);
  const sources = {
    ...names,
    membersByServerKey: {
      [resourceKey({ host: channel.host, id: channel.server_id })]: [
        {
          user: bo,
          profile: profile(40, "Captain"),
          role: "member" as const,
          joined_at: time(1),
          updated_at: time(1),
        },
      ],
    },
  };
  const asDana = {
    ...posts[1],
    starter_preview: {
      author: bo,
      profile: profile(41, "Dana"),
      body: "",
      deleted_at: null,
    },
  };
  const found = (creator: string) => {
    const list = postList.postListOf({}, channel);
    return postList
      .listedPosts(
        {
          threadByKey: {
            [resourceKey(posts[0])]: posts[0],
            [resourceKey(asDana)]: asDana,
          },
        },
        readPositions([]),
        sources,
        channel,
        { ...list, query: { ...list.query, creator }, isLoaded: true }
      )
      .map((post) => post.title);
  };
  assert.deepEqual(found("dana"), ["Post 2"]);
  assert.deepEqual(found("captain"), ["Post 1"]);
  assert.deepEqual(found("bo@a"), ["Post 2", "Post 1"]);
});

it("moving between posts keeps their order from when one was opened", () => {
  // Opened, and so read, post 3 still comes before post 1
  const {
    previous: [previous],
    next: [next],
  } = postList.adjacentPosts(
    threads,
    readPositions([2, 3, 4, 5]),
    names,
    channel,
    {
      ...postList.postListOf({}, channel),
      isLoaded: true,
      openedReadPositions: readPositions([2, 4, 5]),
    },
    posts[2]
  );
  assert.deepEqual([previous?.title, next?.title], [undefined, "Post 1"]);
});

it("posts after the loaded pages have no known neighbors", () => {
  const list = {
    ...postList.postListOf({}, channel),
    isLoaded: true,
    next: { after_time: time(4), after_id: posts[3].id, after_unread: false },
  };
  const around = (n: number) =>
    postList.adjacentPosts(
      threads,
      readPositions([1, 2, 3, 4, 5]),
      names,
      channel,
      list,
      posts[n - 1]
    );
  assert.equal(around(4).previous[0]?.title, "Post 5");
  assert.deepEqual(around(2), { previous: [], next: [] });
});

it.effect(
  "refreshing finds posts that moved anywhere in the loaded pages",
  () =>
    Effect.gen(function* () {
      requests.length = 0;
      registry.set(threadState.threadsAtom, threadState.initialThreadsState);
      registry.set(
        readPositionsStore.readPositionsAtom,
        readPositions([1, 2, 3, 4])
      );
      const cursor = (n: number, after_unread: boolean) => ({
        after_time: time(n),
        after_id: posts[n - 1].id,
        after_unread,
      });
      const reply = (
        index: number,
        listed: number[],
        next: ReturnType<typeof cursor> | null
      ) => {
        requests[index].resolve({
          type: "threads_get_by_channel",
          data: { threads: listed.map((n) => posts[n - 1]), next },
        });
      };
      const noteActivity = () => {
        registry.update(
          threadState.unloadedThreadActivityAtom,
          (count) => count + 1
        );
      };
      const listed = () =>
        postList
          .listedPosts(
            registry.get(threadState.threadsAtom),
            registry.get(readPositionsStore.readPositionsAtom),
            names,
            channel,
            postList.postListOf(registry.get(postList.postListsAtom), channel)
          )
          .map((post) => post.title);
      const loading = yield* Effect.forkScoped(
        postList.loadPostPage(channel, "first"),
        { startImmediately: true }
      );
      // While it loads, post 2 turns unread, which the page may predate
      registry.set(
        readPositionsStore.readPositionsAtom,
        readPositions([1, 3, 4])
      );
      noteActivity();
      reply(0, [5, 4, 3], cursor(3, false));
      yield* Fiber.join(loading);
      assert.deepEqual(listed(), ["Post 5", "Post 4", "Post 3"]);
      const refresh = Effect.forkScoped(postList.refreshPostList(channel), {
        startImmediately: true,
      });
      // So the list is loaded again, up to where it ended
      const first = yield* refresh;
      reply(1, [5], cursor(5, true));
      yield* Effect.yieldNow;
      const second = requests[2]?.request;
      assert.ok(second?.type === "threads_get_by_channel");
      assert.equal(second.data.after_id, posts[4].id);
      reply(2, [2, 4, 3], cursor(3, false));
      yield* Fiber.join(first);
      assert.equal(requests.length, 3);
      assert.deepEqual(listed(), ["Post 5", "Post 2", "Post 4", "Post 3"]);
      // Not again until there's more activity
      yield* postList.refreshPostList(channel);
      assert.equal(requests.length, 3);
      noteActivity();
      const refreshing = yield* refresh;
      // Activity meanwhile leaves the list behind, as failing does
      noteActivity();
      yield* postList.refreshPostList(channel);
      assert.equal(requests.length, 4);
      reply(3, [5, 2, 4, 3, 1], cursor(1, false));
      yield* Fiber.join(refreshing);
      const failing = yield* refresh;
      requests[4].reject(new SessionChangedError());
      yield* Fiber.join(failing);
      assert.equal(requests.length, 5);
      const again = yield* refresh;
      reply(5, [5, 2, 4, 3, 1], cursor(1, false));
      yield* Fiber.join(again);
      // Pages that reach further don't move the end
      assert.deepEqual(listed(), ["Post 5", "Post 2", "Post 4", "Post 3"]);
      // A next page may predate activity that a refresh meanwhile didn't
      const next = yield* Effect.forkScoped(
        postList.loadPostPage(channel, "next"),
        { startImmediately: true }
      );
      noteActivity();
      const meanwhile = yield* refresh;
      reply(7, [5, 2, 4, 3], cursor(3, false));
      yield* Fiber.join(meanwhile);
      reply(6, [1], null);
      yield* Fiber.join(next);
      const last = yield* refresh;
      assert.equal(requests.length, 9);
      reply(8, [5, 2, 4, 3, 1], null);
      yield* Fiber.join(last);
      assert.equal(listed().length, 5);
      // Choosing the query it has keeps the list
      const { query } = postList.postListOf(
        registry.get(postList.postListsAtom),
        channel
      );
      postList.setPostQuery(channel, { ...query });
      assert.equal(listed().length, 5);
      // Refreshing stops once another query, as another account, has the list
      noteActivity();
      const stopped = yield* refresh;
      postList.setPostQuery(channel, { ...query, sort: "created" });
      reply(9, [5], cursor(5, true));
      yield* Fiber.join(stopped);
      assert.equal(requests.length, 10);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "opening a forum while its first page loads doesn't load it again",
  () =>
    Effect.gen(function* () {
      requests.length = 0;
      registry.set(postList.postListsAtom, {});
      registry.set(threadState.threadsAtom, threadState.initialThreadsState);
      const prefetch = yield* Effect.forkScoped(
        postList.loadPostList(channel, false),
        { startImmediately: true }
      );
      yield* postList.loadPostList(channel, true);
      assert.equal(requests.length, 1);
      requests[0].resolve({
        type: "threads_get_by_channel",
        data: { threads: [], next: null },
      });
      yield* Fiber.join(prefetch);
      const list = () =>
        postList.postListOf(registry.get(postList.postListsAtom), channel);
      assert.equal(list().isLoaded, true);
      yield* postList.loadPostList(channel, true);
      yield* postList.refreshPostList(channel);
      assert.equal(requests.length, 1);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("closing a post reaches a list loaded before its server", () =>
  Effect.gen(function* () {
    requests.length = 0;
    registry.set(postList.postListsAtom, {});
    registry.set(threadState.threadsAtom, threadState.initialThreadsState);
    const prefetch = yield* Effect.forkScoped(
      postList.loadPostList(channel, false),
      { startImmediately: true }
    );
    // Before the page, which predates it
    updates.handleRunelinkUpdate({
      type: "thread_upserted",
      data: { ...posts[4], archived_at: time(6), updated_at: time(6) },
    });
    requests[0].resolve({
      type: "threads_get_by_channel",
      data: { threads: [posts[4], posts[3]], next: null },
    });
    yield* Fiber.join(prefetch);
    const listed = postList.listedPosts(
      registry.get(threadState.threadsAtom),
      readPositions([]),
      names,
      channel,
      postList.postListOf(registry.get(postList.postListsAtom), channel)
    );
    assert.deepEqual(
      listed.map((post) => post.title),
      ["Post 4"]
    );
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("finding the next post loads its page again after a failure", () =>
  Effect.gen(function* () {
    requests.length = 0;
    registry.set(postList.postListsAtom, {});
    registry.set(threadState.threadsAtom, threadState.initialThreadsState);
    const loading = yield* Effect.forkScoped(
      postList.loadPostList(channel, false),
      { startImmediately: true }
    );
    requests[0].resolve({
      type: "threads_get_by_channel",
      data: {
        threads: [posts[4], posts[3]],
        next: {
          after_time: time(4),
          after_id: posts[3].id,
          after_unread: false,
        },
      },
    });
    yield* Fiber.join(loading);

    const find = () =>
      Effect.forkScoped(postList.findNextPost(channel, posts[3]), {
        startImmediately: true,
      });
    const failed = yield* find();
    assert.equal(requests.length, 2);
    const error = new SessionChangedError();
    requests[1].reject(error);
    const failure = yield* Fiber.join(failed).pipe(Effect.flip);
    assert.equal(failure, error);
    assert.equal(requests.length, 2);

    const retried = yield* find();
    assert.equal(requests.length, 3);
    requests[2].resolve({
      type: "threads_get_by_channel",
      data: { threads: [posts[2]], next: null },
    });
    const found = yield* Fiber.join(retried);
    assert.equal(found?.title, "Post 3");
  }).pipe(Effect.provideService(sessionTag, session))
);
