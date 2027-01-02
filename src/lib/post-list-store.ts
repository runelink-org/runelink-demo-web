import { resourceKey, serverRefOf, textChannelRefOf } from "@runelink/sdk";
import type {
  MessagePosition,
  ResourceKey,
  ServerChannelId,
  ServerThread,
  ServerThreadPage,
  ServerThreadPageCursor,
  UserRef,
} from "@runelink/sdk";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import { sameUserRef } from "@/lib/account-storage";
import { appAtomRegistry, getState, stateAtom } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { DEFAULT_POST_LIST_QUERY } from "@/lib/post-list-query";
import type { PostListQuery } from "@/lib/post-list-query";
import { RECENT_LOAD_MS } from "@/lib/recent-loads";
import {
  hasReadPosition,
  isReadAt,
  readPositionsAtom,
  summaryPosition,
} from "@/lib/read-positions-store";
import type { ReadPositionsState } from "@/lib/read-positions-store";
import { omitRecordKeys } from "@/lib/record";
import { requestFailureMessage } from "@/lib/request-failure";
import { compareTimestamps } from "@/lib/resource-version";
import { request } from "@/lib/runelink-session";
import {
  bindStoreToActiveAccount,
  bindStoreToSocket,
} from "@/lib/runelink-store-utils";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { rangeOf } from "@/lib/text-range";
import type { TextRange } from "@/lib/text-range";
import {
  isThreadOf,
  threadsAtom,
  unloadedThreadActivityAtom,
} from "@/lib/thread-state";
import type { ThreadsState } from "@/lib/thread-state";
import {
  THREAD_PAGE_LIMIT,
  checkMissingThreads,
  storeThreads,
} from "@/lib/threads-store";
import {
  currentProfile,
  getNameSources,
  shownUserName,
} from "@/lib/profiles-store";
import type { NameSources } from "@/lib/profiles-store";

// How many posts a page lists
const POST_PAGE_LIMIT = 30;

export type PostList = {
  query: PostListQuery;
  // Whether the first page for the query loaded
  isLoaded: boolean;
  // When it did
  loadedAt: number;
  // Where the page after those loaded starts, unless they reach the end
  next: ServerThreadPageCursor | null;
  // The count of activity in unloaded threads that the pages are current with,
  // or null if they may not be
  activity: number | null;
  isLoading: boolean;
  error: string | null;
  // The read positions when a post was first opened since the list was last
  // shown. Moving between posts goes by them, so that reading posts doesn't
  // move them.
  openedReadPositions: ReadPositionsState | null;
};

export const postListsAtom = stateAtom<
  Record<ResourceKey<ServerChannelId>, PostList>
>({});

type ChannelOfList = Pick<
  ForumServerChannel,
  "host" | "id" | "server_id" | "text_channel_id"
>;

function listKey(channel: ChannelOfList): ResourceKey<ServerChannelId> {
  return resourceKey({ host: channel.host, id: channel.id });
}

function initialList(query: PostListQuery): PostList {
  return {
    query,
    isLoaded: false,
    loadedAt: 0,
    next: null,
    activity: null,
    isLoading: false,
    error: null,
    openedReadPositions: null,
  };
}

const DEFAULT_LIST = initialList(DEFAULT_POST_LIST_QUERY);

/** A channel's list, or a new one with the default query. */
export function postListOf(
  lists: Record<ResourceKey<ServerChannelId>, PostList>,
  channel: ChannelOfList
): PostList {
  return lists[listKey(channel)] ?? DEFAULT_LIST;
}

/**
 * The parts of a post's shown name and of its creator's `name@host` that a
 * query's creator filter matches, as hosts match it, or null for those it
 * doesn't. A deleted creator is null.
 */
export function creatorMatch(
  {
    creator,
    isCreatorExact,
  }: Pick<PostListQuery, "creator" | "isCreatorExact">,
  shownName: string,
  userRef: UserRef | null
): { shownName: TextRange | null; userRef: TextRange | null } {
  const text = creator.toLowerCase();
  return {
    shownName:
      !isCreatorExact || shownName.toLowerCase() === text
        ? rangeOf(shownName, text)
        : null,
    userRef: userRef && userRefMatch(userRef, text, isCreatorExact),
  };
}

function userRefMatch(
  { name, host }: UserRef,
  text: string,
  isExact: boolean
): TextRange | null {
  const userRef = `${name}@${host}`;
  if (!isExact) return rangeOf(text.includes("@") ? userRef : name, text);
  return [name, `@${host}`, userRef].includes(text)
    ? rangeOf(userRef, text)
    : null;
}

function matchesCreator(
  query: PostListQuery,
  sources: NameSources,
  { host, server_id, creator, starter_preview }: ServerThread
): boolean {
  if (query.creator === "") return true;
  const profile = starter_preview?.profile ?? null;
  const profileName =
    profile && currentProfile(sources, host, profile).display_name;
  const name =
    profileName ??
    (creator && shownUserName(sources, { host, id: server_id }, creator));
  if (name === null) return false;
  const { shownName, userRef } = creatorMatch(query, name, creator);
  return shownName !== null || userRef !== null;
}

// When a thread sorts, as hosts sort it
function sortTimeOf(thread: ServerThread, sort: PostListQuery["sort"]): string {
  return sort === "created"
    ? thread.created_at
    : (thread.latest_message?.created_at ?? thread.created_at);
}

/**
 * Orders sort positions as a list with this query does, first to last: unread
 * ones first, then by time, then ID, as hosts order them.
 */
function compareInList(
  query: PostListQuery,
  a: ServerThreadPageCursor,
  b: ServerThreadPageCursor
): number {
  if (a.after_unread !== b.after_unread) return a.after_unread ? -1 : 1;
  const byTime = compareTimestamps(a.after_time, b.after_time);
  const [aId, bId] = [a.after_id.toLowerCase(), b.after_id.toLowerCase()];
  const ascending =
    byTime === 0 ? Order.String(aId, bId) : Order.Number(byTime, 0);
  return query.direction === "ascending" ? ascending : -ascending;
}

/** Whether what's unread in a forum is known, from its read position. */
export function isUnreadKnown(
  readPositions: ReadPositionsState,
  channel: ChannelOfList
): boolean {
  return (
    resourceKey(textChannelRefOf(channel)) in
    readPositions.summaryByTextChannelKey
  );
}

// Where a post is in a list
function positionInList(
  readPositions: ReadPositionsState,
  channel: ChannelOfList,
  query: PostListQuery,
  thread: ServerThread
): ServerThreadPageCursor {
  return {
    after_time: sortTimeOf(thread, query.sort),
    after_id: thread.id,
    after_unread:
      query.isUnreadFirst &&
      !isPostRead(
        readPositions,
        channel,
        thread,
        authAtom.pipe(getState, getActiveAccount)
      ),
  };
}

function matchesQuery(
  query: PostListQuery,
  sources: NameSources,
  thread: ServerThread,
  isJoined: boolean
): boolean {
  if (query.status === "open" && thread.archived_at !== null) return false;
  if (query.status === "closed" && thread.archived_at === null) return false;
  if (query.joined === "joined" && !isJoined) return false;
  if (query.joined === "not_joined" && isJoined) return false;
  if (query.title !== "" && rangeOf(thread.title ?? "", query.title) === null) {
    return false;
  }
  return matchesCreator(query, sources, thread);
}

/**
 * The posts a forum's list shows, in its order: those loaded that match its
 * query, up to where its loaded pages end. The threads the client knows are
 * kept current by updates, so the list follows them too.
 */
export function listedPosts(
  threads: ThreadsState,
  readPositions: ReadPositionsState,
  sources: NameSources,
  channel: ChannelOfList,
  list: PostList
): readonly ServerThread[] {
  if (!list.isLoaded) return [];
  const { query, next } = list;
  const serverRef = serverRefOf(channel);
  const listed = Object.values(threads.threadByKey)
    .filter(
      (thread) =>
        isThreadOf(thread, serverRef, channel.id) &&
        matchesQuery(
          query,
          sources,
          thread,
          hasReadPosition(readPositions, textChannelRefOf(thread))
        )
    )
    // Once for each, as sorting compares them many times
    .map((thread) => ({
      thread,
      position: positionInList(readPositions, channel, query, thread),
    }))
    .filter(
      ({ position }) =>
        next === null || compareInList(query, position, next) <= 0
    );
  return Arr.sortWith(
    listed,
    ({ position }) => position,
    Order.make((a, b) => Order.Number(compareInList(query, a, b), 0))
  ).map(({ thread }) => thread);
}

export type AdjacentPosts = {
  previous: readonly ServerThread[];
  next: readonly ServerThread[];
};

export const NO_ADJACENT_POSTS: AdjacentPosts = { previous: [], next: [] };

/**
 * The posts before and after one in a forum's list, each nearest first. It
 * needn't be in the list, as when filters leave it out. None are known for one
 * after the loaded pages.
 */
export function adjacentPosts(
  threads: ThreadsState,
  readPositions: ReadPositionsState,
  sources: NameSources,
  channel: ChannelOfList,
  list: PostList,
  thread: ServerThread
): AdjacentPosts {
  const { query } = list;
  const positions = list.openedReadPositions ?? readPositions;
  const posts = listedPosts(threads, positions, sources, channel, list);
  const positionOf = (post: ServerThread) =>
    positionInList(positions, channel, query, post);
  // The thread given may have old activity
  const position = positionOf(
    threads.threadByKey[resourceKey(thread)] ?? thread
  );
  if (list.next !== null && compareInList(query, position, list.next) > 0) {
    return NO_ADJACENT_POSTS;
  }
  const order = (post: ServerThread) =>
    compareInList(query, positionOf(post), position);
  return {
    previous: Arr.reverse(posts.filter((post) => order(post) < 0)),
    next: posts.filter((post) => order(post) > 0),
  };
}

// Each first page started for a channel gets a new token, so that a page for
// another query or account, or from before reloading, is dropped
let loads = 0;
const loadTokenByKey = new Map<ResourceKey<ServerChannelId>, number>();
// The tokens of lists being loaded again
const refreshingTokens = new Set<number>();
// Lists loaded before the connection dropped, until they load again
const missedKeys = new Set<string>();
// Where the reader was in a list, by channel key: the sort position of a post
// near the top of the view and how far its top was below the top of the view,
// or none at the top. Unlike the post, the position keeps its place as posts
// move, close or are deleted.
const scrollByKey = new Map<
  ResourceKey<ServerChannelId>,
  { position: ServerThreadPageCursor; offset: number }
>();

function startLoad(key: ResourceKey<ServerChannelId>): void {
  loads += 1;
  loadTokenByKey.set(key, loads);
}

function updateList(
  channel: ChannelOfList,
  update: (list: PostList) => PostList
): void {
  appAtomRegistry.update(postListsAtom, (lists) => ({
    ...lists,
    [listKey(channel)]: update(postListOf(lists, channel)),
  }));
}

/** Whether a channel's list has the query. */
export function isPostQuery(
  channel: ChannelOfList,
  query: PostListQuery
): boolean {
  const current = postListOf(getState(postListsAtom), channel).query;
  return JSON.stringify(query) === JSON.stringify(current);
}

/** Sorts and filters a channel's list anew, unless it has the query. */
export function setPostQuery(
  channel: ChannelOfList,
  query: PostListQuery
): void {
  // As on coming back to the list from a post, which keeps its place
  if (isPostQuery(channel, query)) return;
  startLoad(listKey(channel));
  scrollByKey.delete(listKey(channel));
  updateList(channel, () => initialList(query));
}

// A page of a channel's list, after a cursor or from its start
function requestPage(
  channel: ChannelOfList,
  query: PostListQuery,
  after: ServerThreadPageCursor | null,
  limit: number
) {
  return request({
    type: "threads_get_by_channel",
    data: {
      channel_ref: { host: channel.host, id: channel.id },
      sort: query.sort,
      direction: query.direction,
      unread_first: query.isUnreadFirst,
      ...(query.status !== "all" && { archived: query.status === "closed" }),
      ...(query.joined !== "any" && { joined: query.joined === "joined" }),
      ...(query.title !== "" && { title: query.title }),
      ...(query.creator !== "" && {
        creator: query.creator,
        creator_exact: query.isCreatorExact,
      }),
      ...after,
      limit,
    },
  });
}

/**
 * Loads a channel's list again as far as it's loaded, unless it's current, for
 * posts that moved into that range, which can be anywhere in it: a reply may
 * put a post last among the unread ones, or first among the read ones. One
 * call at a time does so for a list. Activity meanwhile, or a failure, leaves
 * it behind.
 */
export const refreshPostList = Effect.fn("PostList.refresh")(function* (
  channel: ChannelOfList
) {
  const key = listKey(channel);
  const token = loadTokenByKey.get(key);
  const listNow = () => postListOf(getState(postListsAtom), channel);
  const { query, isLoaded, activity: known } = listNow();
  // What the pages being loaded will be current with
  const activity = getState(unloadedThreadActivityAtom);
  if (
    token === undefined ||
    refreshingTokens.has(token) ||
    !isLoaded ||
    known === activity
  ) {
    return;
  }
  refreshingTokens.add(token);
  const reloaded = yield* Effect.gen(function* () {
    let after: ServerThreadPageCursor | null = null;
    for (;;) {
      const page: ServerThreadPage = (yield* requestPage(
        channel,
        query,
        after,
        THREAD_PAGE_LIMIT
      )).data;
      if (loadTokenByKey.get(key) !== token) return null;
      storeThreads(page.threads);
      const { next: end } = listNow();
      after = page.next;
      if (after === null) return { next: null };
      if (end !== null && compareInList(query, after, end) >= 0) return {};
    }
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("Failed to refresh a post list", error).pipe(
        Effect.as(null)
      )
    ),
    Effect.ensuring(Effect.sync(() => refreshingTokens.delete(token)))
  );
  if (reloaded === null) return;
  const current = { ...reloaded, activity, error: null };
  updateList(channel, (list) => ({ ...list, ...current }));
});

/**
 * Loads the first page of a channel's list, as on opening it, or the page
 * after those loaded. This checks the stored posts it was expected to list,
 * which may have been closed or deleted meanwhile. The list shows a failure,
 * which this also returns.
 */
export const loadPostPage = Effect.fn("PostList.loadPage")(function* (
  channel: ChannelOfList,
  page: "first" | "next"
) {
  const key = listKey(channel);
  const list = postListOf(getState(postListsAtom), channel);
  if (page === "next" && (list.next === null || list.isLoading)) return null;
  if (page === "first") startLoad(key);
  const token = loadTokenByKey.get(key);
  const isCurrent = () => loadTokenByKey.get(key) === token;
  const activity = getState(unloadedThreadActivityAtom);
  const { query } = list;
  updateList(channel, (current) => ({
    ...current,
    isLoading: true,
    error: null,
  }));
  const reply = yield* requestPage(
    channel,
    query,
    page === "next" ? list.next : null,
    POST_PAGE_LIMIT
  ).pipe(Effect.result);
  if (!isCurrent()) return null;
  if (Result.isFailure(reply)) {
    const { failure } = reply;
    updateList(channel, (current) => ({
      ...current,
      isLoading: false,
      error: requestFailureMessage(failure),
    }));
    return failure;
  }
  const { threads, next } = reply.success.data;
  // Stored posts in the new page's range that it didn't return, as ones
  // changed while disconnected, before storing it changes them
  const readPositions = getState(readPositionsAtom);
  const after = page === "next" ? list.next : null;
  const expected = listedPosts(
    getState(threadsAtom),
    readPositions,
    getNameSources(),
    channel,
    { ...list, isLoaded: true, next }
  ).filter(
    (thread) =>
      (after === null ||
        compareInList(
          query,
          positionInList(readPositions, channel, query, thread),
          after
        ) > 0) &&
      !threads.some((listed) => listed.id === thread.id)
  );
  storeThreads(threads);
  if (page === "first") missedKeys.delete(key);
  updateList(channel, (current) => ({
    ...current,
    isLoaded: true,
    loadedAt: page === "first" ? Date.now() : current.loadedAt,
    next,
    // The page may predate a message that moved a post into its range
    activity:
      page === "first" || current.activity === activity ? activity : null,
    isLoading: false,
  }));
  yield* checkMissingThreads(expected);
  return null;
});

/**
 * Finds the post after one in a forum's list, loading pages until one has it
 * or the list ends. A page that failed to load before loads again.
 */
export const findNextPost = Effect.fn("PostList.findNext")(function* (
  channel: ChannelOfList,
  thread: ServerThread
) {
  for (;;) {
    const list = postListOf(getState(postListsAtom), channel);
    const next = adjacentPosts(
      getState(threadsAtom),
      getState(readPositionsAtom),
      getNameSources(),
      channel,
      list,
      thread
    ).next.at(0);
    if (next !== undefined || list.next === null) return next;
    const failure = yield* loadPostPage(channel, "next");
    if (failure !== null) return yield* failure;
    // Another load was running, so wait for it
    if (postListOf(getState(postListsAtom), channel).isLoading) {
      yield* Effect.sleep("100 millis");
    }
  }
});

/**
 * Loads the first page of a channel's list on showing it. If it's loaded,
 * `reload` has it refreshed instead, so that the reader keeps their place. A
 * list loaded before the connection dropped, which may have missed changes,
 * loads from its first page, and so loses the reader's place past it.
 */
export const loadPostList = Effect.fn("PostList.load")(function* (
  channel: ChannelOfList,
  reload: boolean
) {
  const list = getState(postListsAtom)[listKey(channel)];
  if (reload && list !== undefined) {
    updateList(channel, (current) => ({
      ...current,
      // Follows activity already if it was just prefetched
      activity:
        Date.now() - current.loadedAt < RECENT_LOAD_MS
          ? current.activity
          : null,
      openedReadPositions: null,
    }));
  }
  // Already loading its first page, such as for its sidebar row
  if (list?.isLoading && !list.isLoaded) return;
  if (!list?.isLoaded || missedKeys.has(listKey(channel))) {
    yield* loadPostPage(channel, "first");
  }
});

/** Removes the lists of channels that are gone. */
export function removePostLists(
  channelKeys: readonly ResourceKey<ServerChannelId>[]
): void {
  for (const key of channelKeys) {
    loadTokenByKey.delete(key);
    missedKeys.delete(key);
    scrollByKey.delete(key);
  }
  appAtomRegistry.update(postListsAtom, (lists) =>
    omitRecordKeys(lists, channelKeys)
  );
}

/** Keeps the order of a list's posts for moving between them, on opening one. */
export function keepPostOrder(channel: ChannelOfList): void {
  updateList(channel, (list) => ({
    ...list,
    openedReadPositions:
      list.openedReadPositions ?? getState(readPositionsAtom),
  }));
}

/** Notes where the reader is in a list, at a post in view, or the top. */
export function setPostScroll(
  channel: ChannelOfList,
  top: { thread: ServerThread; offset: number } | null
): void {
  const key = listKey(channel);
  if (top === null) {
    scrollByKey.delete(key);
    return;
  }
  const { query } = postListOf(getState(postListsAtom), channel);
  scrollByKey.set(key, {
    position: positionInList(
      getState(readPositionsAtom),
      channel,
      query,
      top.thread
    ),
    offset: top.offset,
  });
}

/**
 * Where to scroll a list back to: the first post listed at or after where
 * the reader was, and how far below the top of the view it was.
 */
export function postScrollOf(
  channel: ChannelOfList,
  posts: readonly ServerThread[]
): { index: number; offset: number } | null {
  const saved = scrollByKey.get(listKey(channel));
  if (saved === undefined) return null;
  const { query } = postListOf(getState(postListsAtom), channel);
  const readPositions = getState(readPositionsAtom);
  const index = posts.findIndex(
    (thread) =>
      compareInList(
        query,
        positionInList(readPositions, channel, query, thread),
        saved.position
      ) >= 0
  );
  return index === -1 ? null : { index, offset: saved.offset };
}

/** Where a post's starter message is, for its read position. */
export function starterPositionOf(
  thread: ServerThread
): MessagePosition | null {
  return thread.starter_message_id === null ||
    thread.starter_created_at === null
    ? null
    : { id: thread.starter_message_id, created_at: thread.starter_created_at };
}

/**
 * Whether to show a post as read: its starter message, by being there or
 * later in the channel's position, marked, or theirs, and, if they are in it,
 * its replies. Closed posts always are, as they don't count as unread.
 */
export function isPostRead(
  readPositions: ReadPositionsState,
  channel: ChannelOfList,
  thread: ServerThread,
  account: UserRef | null
): boolean {
  if (thread.archived_at !== null) return true;
  const replies =
    readPositions.summaryByTextChannelKey[
      resourceKey(textChannelRefOf(thread))
    ];
  if (replies !== undefined && replies.unread_count > 0) return false;
  return isStarterRead(readPositions, channel, thread, account);
}

/** Whether the user has read a post's starter message. */
export function isStarterRead(
  readPositions: ReadPositionsState,
  channel: ChannelOfList,
  thread: ServerThread,
  account: UserRef | null
): boolean {
  const starter = starterPositionOf(thread);
  if (
    starter === null ||
    thread.starter_preview?.deleted_at != null ||
    sameUserRef(account, thread.starter_preview?.author ?? thread.creator)
  ) {
    return true;
  }
  const summary =
    readPositions.summaryByTextChannelKey[
      resourceKey(textChannelRefOf(channel))
    ];
  if (summary === undefined) return false;
  return isReadAt(summaryPosition(summary), starter);
}

bindStoreToActiveAccount(() => {
  loadTokenByKey.clear();
  missedKeys.clear();
  scrollByKey.clear();
  appAtomRegistry.set(postListsAtom, {});
});

bindStoreToSocket(() => {
  for (const key of Object.keys(getState(postListsAtom))) {
    missedKeys.add(key);
  }
});
