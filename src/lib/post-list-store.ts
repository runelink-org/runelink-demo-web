import {
  ServerThreadSortSchema,
  SortDirectionSchema,
  resourceKey,
  serverRefOf,
  textChannelRefOf,
} from "@runelink/sdk";
import type {
  MessagePosition,
  ResourceKey,
  ServerChannelId,
  ServerThread,
  ServerThreadPageCursor,
  UserRef,
} from "@runelink/sdk";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import { sameUserRef } from "@/lib/account-storage";
import { appAtomRegistry, getState, stateAtom } from "@/lib/atom-registry";
import {
  hasReadPosition,
  isReadAt,
  readPositionsAtom,
  summaryPosition,
} from "@/lib/read-positions-store";
import type { ReadPositionsState } from "@/lib/read-positions-store";
import { requestFailureMessage } from "@/lib/request-failure";
import { compareTimestamps } from "@/lib/resource-version";
import { request } from "@/lib/runelink-session";
import {
  bindStoreToActiveAccount,
  bindStoreToSocket,
} from "@/lib/runelink-store-utils";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { isThreadOf, threadsAtom } from "@/lib/thread-state";
import type { ThreadsState } from "@/lib/thread-state";
import { checkMissingThreads, storeThreads } from "@/lib/threads-store";
import { userName, usersAtom } from "@/lib/users-store";
import type { UsersState } from "@/lib/users-store";

// How many posts a page lists
const POST_PAGE_LIMIT = 30;
const QUERY_STORAGE_KEY_PREFIX = "runelink.demo.post-list.";

const PostListQuerySchema = Schema.Struct({
  sort: ServerThreadSortSchema,
  direction: SortDirectionSchema,
  status: Schema.Literals(["open", "closed", "all"]),
  joined: Schema.Literals(["any", "joined", "not_joined"]),
  // Text in a title, without spaces around it
  title: Schema.String,
  // Text in a display name, username or `name@host`, without spaces around it
  creator: Schema.String,
  // Whether the creator is a whole one of those, or an `@host`
  isCreatorExact: Schema.Boolean,
});

/** How a forum's list is sorted and filtered. */
export type PostListQuery = typeof PostListQuerySchema.Type;

const DEFAULT_QUERY: PostListQuery = {
  sort: "latest_activity",
  direction: "descending",
  status: "open",
  joined: "any",
  title: "",
  creator: "",
  isCreatorExact: false,
};

const decodeStoredQuery = Schema.decodeUnknownOption(
  Schema.fromJsonString(PostListQuerySchema)
);

type PostList = {
  query: PostListQuery;
  // Whether the first page for the query loaded
  isLoaded: boolean;
  // Where the page after those loaded starts, unless they reach the end
  next: ServerThreadPageCursor | null;
  isLoading: boolean;
  error: string | null;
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

function storageKey(channel: ChannelOfList): string {
  return `${QUERY_STORAGE_KEY_PREFIX}${listKey(channel)}`;
}

// Remembered per device, so it may be missing or unavailable
function loadStoredQuery(channel: ChannelOfList): PostListQuery {
  return Option.liftThrowable(() =>
    window.localStorage.getItem(storageKey(channel))
  )().pipe(
    Option.flatMap(decodeStoredQuery),
    Option.getOrElse(() => DEFAULT_QUERY)
  );
}

function storeQuery(channel: ChannelOfList, query: PostListQuery): void {
  Option.liftThrowable(() => {
    window.localStorage.setItem(storageKey(channel), JSON.stringify(query));
  })();
}

function initialList(query: PostListQuery): PostList {
  return { query, isLoaded: false, next: null, isLoading: false, error: null };
}

/** A channel's list, or a new one with its remembered query. */
export function postListOf(
  lists: Record<ResourceKey<ServerChannelId>, PostList>,
  channel: ChannelOfList
): PostList {
  return lists[listKey(channel)] ?? initialList(loadStoredQuery(channel));
}

type TextRange = { start: number; end: number };

/** Where a text has a part, ignoring case. */
export function rangeOf(text: string, part: string): TextRange | null {
  const start = text.toLowerCase().indexOf(part.toLowerCase());
  return start === -1 ? null : { start, end: start + part.length };
}

/**
 * The parts of a user's shown name and of their `name@host` that a query's
 * creator filter matches, as hosts match it, or null for those it doesn't.
 */
export function creatorMatch(
  {
    creator,
    isCreatorExact,
  }: Pick<PostListQuery, "creator" | "isCreatorExact">,
  shownName: string,
  { name, host }: UserRef
): { shownName: TextRange | null; userRef: TextRange | null } {
  const text = creator.toLowerCase();
  const userRef = `${name}@${host}`;
  if (!isCreatorExact) {
    return {
      shownName: rangeOf(shownName, text),
      userRef: rangeOf(text.includes("@") ? userRef : name, text),
    };
  }
  return {
    shownName:
      shownName.toLowerCase() === text ? rangeOf(shownName, text) : null,
    userRef: [name, `@${host}`, userRef].includes(text)
      ? rangeOf(userRef, text)
      : null,
  };
}

function matchesCreator(
  query: PostListQuery,
  userByRefKey: UsersState["userByRefKey"],
  creator: ServerThread["creator"]
): boolean {
  if (query.creator === "") return true;
  if (creator === null) return false;
  const { shownName, userRef } = creatorMatch(
    query,
    userName(userByRefKey, creator),
    creator
  );
  return shownName !== null || userRef !== null;
}

// When a thread sorts, as hosts sort it
function sortTimeOf(thread: ServerThread, sort: PostListQuery["sort"]): string {
  return sort === "created"
    ? thread.created_at
    : (thread.latest_message?.created_at ?? thread.created_at);
}

/**
 * Orders sort positions as a list with this query does, first to last: by
 * time, then ID, as hosts order them.
 */
function compareInList(
  query: PostListQuery,
  a: ServerThreadPageCursor,
  b: ServerThreadPageCursor
): number {
  const byTime = compareTimestamps(a.after_time, b.after_time);
  const [aId, bId] = [a.after_id.toLowerCase(), b.after_id.toLowerCase()];
  const ascending =
    byTime === 0 ? Order.String(aId, bId) : Order.Number(byTime, 0);
  return query.direction === "ascending" ? ascending : -ascending;
}

// Whichever of the ends of two loaded ranges reaches further, where null is
// the end of the list
function furtherCursor(
  query: PostListQuery,
  a: ServerThreadPageCursor | null,
  b: ServerThreadPageCursor | null
): ServerThreadPageCursor | null {
  if (a === null || b === null) return null;
  return compareInList(query, a, b) > 0 ? a : b;
}

function positionInList(
  query: PostListQuery,
  thread: ServerThread
): ServerThreadPageCursor {
  return { after_time: sortTimeOf(thread, query.sort), after_id: thread.id };
}

function matchesQuery(
  query: PostListQuery,
  userByRefKey: UsersState["userByRefKey"],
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
  return matchesCreator(query, userByRefKey, thread.creator);
}

/**
 * The posts a forum's list shows, in its order: those loaded that match its
 * query, up to where its loaded pages end. The threads the client knows are
 * kept current by updates, so the list follows them too.
 */
export function listedPosts(
  threads: ThreadsState,
  readPositions: ReadPositionsState,
  userByRefKey: UsersState["userByRefKey"],
  channel: ChannelOfList,
  list: PostList
): readonly ServerThread[] {
  if (!list.isLoaded) return [];
  const { query, next } = list;
  const serverRef = serverRefOf(channel);
  return Arr.sort(
    Object.values(threads.threadByKey).filter(
      (thread) =>
        isThreadOf(thread, serverRef, channel.id) &&
        matchesQuery(
          query,
          userByRefKey,
          thread,
          hasReadPosition(readPositions, textChannelRefOf(thread))
        ) &&
        (next === null ||
          compareInList(query, positionInList(query, thread), next) <= 0)
    ),
    Order.make<ServerThread>((a, b) =>
      Order.Number(
        compareInList(
          query,
          positionInList(query, a),
          positionInList(query, b)
        ),
        0
      )
    )
  );
}

/**
 * The posts before and after one in a forum's list, which needn't be in it,
 * as when filters leave it out.
 */
export function adjacentPosts(
  threads: ThreadsState,
  readPositions: ReadPositionsState,
  userByRefKey: UsersState["userByRefKey"],
  channel: ChannelOfList,
  list: PostList,
  thread: ServerThread
): { previous: ServerThread | undefined; next: ServerThread | undefined } {
  const posts = listedPosts(
    threads,
    readPositions,
    userByRefKey,
    channel,
    list
  );
  // The thread given may have old activity
  const position = positionInList(
    list.query,
    threads.threadByKey[resourceKey(thread)] ?? thread
  );
  const others = posts.filter((post) => post.id !== thread.id);
  const index = others.findIndex(
    (post) =>
      compareInList(list.query, positionInList(list.query, post), position) > 0
  );
  const after = index === -1 ? others.length : index;
  return { previous: others[after - 1], next: others[after] };
}

// Each first page started for a channel gets a new token, so that a page for
// another query or account, or from before reloading, is dropped
let loads = 0;
const loadTokenByKey = new Map<ResourceKey<ServerChannelId>, number>();
// Lists loaded before the connection dropped, until they load again
const missedKeys = new Set<string>();
// Where the reader was in a list, by channel key: the sort position of the
// topmost post in view and how far its top was below the top of the view, or
// none at the top. Unlike the post, the position keeps its place as posts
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

/** Sorts and filters a channel's list anew, remembering how on this device. */
export function setPostQuery(
  channel: ChannelOfList,
  query: PostListQuery
): void {
  storeQuery(channel, query);
  startLoad(listKey(channel));
  scrollByKey.delete(listKey(channel));
  updateList(channel, () => initialList(query));
}

/**
 * Loads the first page of a channel's list, as on opening it, or the page
 * after those loaded. Loading the first or next page checks the stored
 * posts it was expected to list, which may have been closed or deleted
 * meanwhile. Refreshing loads the first page again, for posts that moved into
 * it, and keeps the pages after it.
 */
export const loadPostPage = Effect.fn("PostList.loadPage")(function* (
  channel: ChannelOfList,
  page: "first" | "next" | "refresh"
) {
  const key = listKey(channel);
  const list = postListOf(getState(postListsAtom), channel);
  if (page === "next" && (list.next === null || list.isLoading)) return;
  if (page === "refresh" && !list.isLoaded) return;
  if (page === "first") startLoad(key);
  const token = loadTokenByKey.get(key);
  const isCurrent = () => loadTokenByKey.get(key) === token;
  const { query } = list;
  if (page !== "refresh") {
    updateList(channel, (current) => ({
      ...current,
      isLoading: true,
      error: null,
    }));
  }
  const reply = yield* request({
    type: "threads_get_by_channel",
    data: {
      channel_ref: { host: channel.host, id: channel.id },
      sort: query.sort,
      direction: query.direction,
      ...(query.status !== "all" && { archived: query.status === "closed" }),
      ...(query.joined !== "any" && { joined: query.joined === "joined" }),
      ...(query.title !== "" && { title: query.title }),
      ...(query.creator !== "" && {
        creator: query.creator,
        creator_exact: query.isCreatorExact,
      }),
      ...(page === "next" && list.next),
      limit: POST_PAGE_LIMIT,
    },
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        if (isCurrent() && page !== "refresh") {
          updateList(channel, (current) => ({
            ...current,
            isLoading: false,
            error: requestFailureMessage(error),
          }));
        }
        return null;
      })
    )
  );
  if (reply === null || !isCurrent()) return;
  const { threads, next } = reply.data;
  // Stored posts in the new page's range that it didn't return, as ones
  // changed while disconnected, before storing it changes them
  const after = page === "next" ? list.next : null;
  const expected =
    page === "refresh"
      ? []
      : listedPosts(
          getState(threadsAtom),
          getState(readPositionsAtom),
          getState(usersAtom).userByRefKey,
          channel,
          { ...list, isLoaded: true, next }
        ).filter(
          (thread) =>
            (after === null ||
              compareInList(query, positionInList(query, thread), after) > 0) &&
            !threads.some((listed) => listed.id === thread.id)
        );
  storeThreads(threads);
  if (page === "first") missedKeys.delete(key);
  updateList(channel, (current) =>
    page === "refresh"
      ? {
          ...current,
          next: furtherCursor(query, current.next, next),
          error: null,
        }
      : { ...current, isLoaded: true, next, isLoading: false }
  );
  yield* checkMissingThreads(expected);
});

/**
 * Loads a channel's list on showing it: its first page, or, if `reload`
 * and it's loaded, that page again, keeping the pages after it, so that the
 * reader keeps their place. A list loaded before the connection dropped,
 * which may have missed changes, loads from its first page, and so loses the
 * reader's place past it.
 */
export const loadPostList = Effect.fn("PostList.load")(function* (
  channel: ChannelOfList,
  reload: boolean
) {
  const list = getState(postListsAtom)[listKey(channel)];
  if (!list?.isLoaded || missedKeys.has(listKey(channel))) {
    yield* loadPostPage(channel, "first");
  } else if (reload) {
    yield* loadPostPage(channel, "refresh");
  }
});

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
    position: positionInList(query, top.thread),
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
  const index = posts.findIndex(
    (thread) =>
      compareInList(query, positionInList(query, thread), saved.position) >= 0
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
