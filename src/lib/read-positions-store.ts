import {
  UNREAD_COUNT_LIMIT,
  compareMessagePositions,
  resourceKey,
  textChannelRefOf,
} from "@runelink/sdk";
import type {
  DmChannelMembership,
  Message,
  MessageId,
  MessagePosition,
  ReadPosition,
  ReadPositionSummary,
  ResourceKey,
  ServerChannel,
  ServerThread,
  TextChannelId,
  TextChannelRef,
} from "@runelink/sdk";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import { sameUserRef } from "@/lib/account-storage";
import {
  appAtomRegistry,
  getState,
  setState,
  stateAtom,
} from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { omitRecordKeys } from "@/lib/record";
import { compareTimestamps } from "@/lib/resource-version";
import { reportRunelinkFailure } from "@/lib/runelink-debug";
import { request } from "@/lib/runelink-session";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";
import { findThreadOfTextChannel, threadsAtom } from "@/lib/thread-state";

export type ReadPositionsState = {
  // Whether the summaries are loaded, and not loading again. While they
  // aren't, updates mark their channels stale instead.
  isLoaded: boolean;
  // Whether to load every summary again, since the account's host connected
  // to one whose channels it may have left out or missed updates from
  isReloadNeeded: boolean;
  summaryByTextChannelKey: Record<
    ResourceKey<TextChannelId>,
    ReadPositionSummary
  >;
  // Text channels whose summaries need fetching again, such as after a
  // deletion
  staleByTextChannelKey: Record<ResourceKey<TextChannelId>, TextChannelRef>;
};

const initialState: ReadPositionsState = {
  isLoaded: false,
  isReloadNeeded: false,
  summaryByTextChannelKey: {},
  staleByTextChannelKey: {},
};

export const readPositionsAtom = stateAtom(initialState);

/**
 * Where the messages that were unread on opening a text channel start, the
 * read position as it was then, or none if nothing had been read, until the
 * reader scrolls past it.
 */
export const newMessagesAtom = stateAtom<NewMessages>(null);

type NewMessages = {
  textChannelKey: ResourceKey<TextChannelId>;
  after: MessagePosition | null;
} | null;

/** Shows or ends the divider above the new messages. */
export function setNewMessages(newMessages: NewMessages): void {
  appAtomRegistry.set(newMessagesAtom, newMessages);
}

/**
 * A text channel to show from its first unread message, as on opening it,
 * even if it's already open and the reader has scrolled away.
 */
export const firstUnreadRequestAtom =
  stateAtom<ResourceKey<TextChannelId> | null>(null);

/** Asks for a text channel to be shown from its first unread message. */
export function showFirstUnread(
  textChannelKey: ResourceKey<TextChannelId> | null
): void {
  appAtomRegistry.set(firstUnreadRequestAtom, textChannelKey);
}

/** Whether `a` is later than `b`, where no position is the earliest. */
export function isLaterPosition(
  a: MessagePosition | null,
  b: MessagePosition | null
): boolean {
  if (a === null) return false;
  return b === null || compareMessagePositions(a, b) > 0;
}

/**
 * The unread count to show. Counts stop at the host's limit, so the label
 * stops just short of it.
 */
export function unreadLabel(count: number): string {
  const most = UNREAD_COUNT_LIMIT - 1;
  return count > most ? `${most}+` : `${count}`;
}

export function selectUnreadCount(
  state: ReadPositionsState,
  textChannelRef: TextChannelRef
): number {
  return (
    state.summaryByTextChannelKey[resourceKey(textChannelRef)]?.unread_count ??
    0
  );
}

// A server channel's own summary, and those of the threads beneath it that the
// user is in
function summariesOfChannel(
  state: ReadPositionsState,
  channel: Pick<ServerChannel, "host" | "id">
): readonly ReadPositionSummary[] {
  return Object.values(state.summaryByTextChannelKey).filter(
    (summary) =>
      summary.text_channel_ref.host === channel.host &&
      summary.channel_id === channel.id
  );
}

/**
 * The unread count of a forum: its unread posts, and the unread replies in
 * the posts the user is in, whose summaries name it.
 */
export function selectForumUnreadCount(
  state: ReadPositionsState,
  channel: Pick<ServerChannel, "host" | "id">
): number {
  return summariesOfChannel(state, channel).reduce(
    (count, summary) => count + summary.unread_count,
    0
  );
}

/**
 * Orders DMs by their latest message, newest first, as the host lists them
 * until the summaries first load. One without messages, or without a summary,
 * goes by when it was created.
 */
export function sortByLatestMessage(
  memberships: readonly DmChannelMembership[],
  state: ReadPositionsState
): readonly DmChannelMembership[] {
  if (Rec.isEmptyRecord(state.summaryByTextChannelKey)) {
    return memberships;
  }
  const latestAt = ({ dm_channel: dmChannel }: DmChannelMembership) =>
    state.summaryByTextChannelKey[resourceKey(textChannelRefOf(dmChannel))]
      ?.latest_message?.created_at ?? dmChannel.created_at;
  return Arr.sort(
    memberships,
    Order.make<DmChannelMembership>((a, b) =>
      Order.Number(compareTimestamps(latestAt(b), latestAt(a)), 0)
    )
  );
}

/** Whether the user is in a thread: has, or is about to have, a position. */
export function hasReadPosition(
  state: ReadPositionsState,
  textChannelRef: TextChannelRef
): boolean {
  const key = resourceKey(textChannelRef);
  return (
    key in state.summaryByTextChannelKey || key in state.staleByTextChannelKey
  );
}

// Only a thread's members have positions in it, so its messages are read by
// no one else. Reloading keeps the positions from before, so they still tell
// meanwhile.
function isOutsideThread(
  state: ReadPositionsState,
  textChannelRef: TextChannelRef
): boolean {
  return (
    !hasReadPosition(state, textChannelRef) &&
    findThreadOfTextChannel(getState(threadsAtom), textChannelRef) !== undefined
  );
}

function markStale(textChannelRef: TextChannelRef): void {
  const key = resourceKey(textChannelRef);
  if (key in getState(readPositionsAtom).staleByTextChannelKey) return;
  setState(readPositionsAtom, (state) => ({
    staleByTextChannelKey: {
      ...state.staleByTextChannelKey,
      [key]: textChannelRef,
    },
  }));
}

function setSummary(summary: ReadPositionSummary): void {
  setState(readPositionsAtom, (state) => ({
    summaryByTextChannelKey: {
      ...state.summaryByTextChannelKey,
      [resourceKey(summary.text_channel_ref)]: summary,
    },
  }));
}

// Keeps only a message's position, as callers may pass a whole message
function positionOf({ id, created_at }: MessagePosition): MessagePosition {
  return { id, created_at };
}

const byPosition = Order.make<MessagePosition>((a, b) =>
  Order.Number(compareMessagePositions(a, b), 0)
);

/**
 * Merges two copies of a read position, which may arrive out of order and
 * leave out marks: the later position, with the marks of both after it,
 * oldest first.
 */
export function mergeReadPositions(
  a: Pick<ReadPosition, "message" | "marks">,
  b: Pick<ReadPosition, "message" | "marks">
): Pick<ReadPosition, "message" | "marks"> {
  const message = isLaterPosition(b.message, a.message) ? b.message : a.message;
  const marks = new Map<MessageId, MessagePosition>();
  for (const mark of [...a.marks, ...b.marks]) {
    if (isLaterPosition(mark, message)) marks.set(mark.id, positionOf(mark));
  }
  return {
    message: message === null ? null : positionOf(message),
    marks: Arr.sort(marks.values(), byPosition),
  };
}

/** Whether a message is read: at or before the position, or marked. */
export function isReadAt(
  position: Pick<ReadPosition, "message" | "marks">,
  message: MessagePosition
): boolean {
  return (
    !isLaterPosition(message, position.message) ||
    position.marks.some((mark) => mark.id === message.id)
  );
}

export function summaryPosition(
  summary: ReadPositionSummary
): Pick<ReadPosition, "message" | "marks"> {
  return { message: summary.read_message, marks: summary.read_marks };
}

/**
 * Moves a read position forward and adds its marks, returning whether that
 * leaves an unread count this client can't work out, as when it falls short
 * of the channel's latest message or marks messages it may have counted.
 */
function moveReadPosition(
  textChannelRef: TextChannelRef,
  position: Pick<ReadPosition, "message" | "marks">
): boolean {
  const state = getState(readPositionsAtom);
  const summary = state.summaryByTextChannelKey[resourceKey(textChannelRef)];
  if (summary === undefined || !state.isLoaded) return true;
  const merged = mergeReadPositions(summaryPosition(summary), position);
  const isMoved = isLaterPosition(merged.message, summary.read_message);
  const knownMarkIds = new Set(summary.read_marks.map(({ id }) => id));
  const hasNewMarks = merged.marks.some(({ id }) => !knownMarkIds.has(id));
  if (!isMoved && !hasNewMarks) return false;
  const isCaughtUp = !isLaterPosition(summary.latest_message, merged.message);
  setSummary({
    ...summary,
    read_message: merged.message,
    read_marks: merged.marks,
    latest_message: isCaughtUp ? merged.message : summary.latest_message,
    unread_count: isCaughtUp ? 0 : summary.unread_count,
  });
  return !isCaughtUp;
}

/**
 * Moves read positions forward, fetching the summaries of channels whose
 * unread counts that leaves unknown.
 */
export function applyReadPositions(positions: readonly ReadPosition[]): void {
  for (const position of positions) {
    if (moveReadPosition(position.text_channel_ref, position)) {
      markStale(position.text_channel_ref);
    }
  }
}

/**
 * Counts a new message from someone else as unread, returning whether it is
 * one. Edits change nothing, and a deleted unread message is counted again by
 * fetching its channel's summary. `isServerOrDm` tells whether its text
 * channel is a DM's or a loaded server channel's.
 */
export function noteMessageForReadPositions(
  message: Message,
  isServerOrDm: boolean
): boolean {
  const state = getState(readPositionsAtom);
  const textChannelRef = textChannelRefOf(message);
  if (isOutsideThread(state, textChannelRef)) return false;
  const summary = state.summaryByTextChannelKey[resourceKey(textChannelRef)];
  const isOwn = sameUserRef(
    authAtom.pipe(getState, getActiveAccount),
    message.author
  );
  // Without a summary that has the message, such as in a DM that someone just
  // started, an edit or deletion would otherwise look new
  const isNew =
    !isOwn && message.edited_at === null && message.deleted_at === null;
  if (summary === undefined || !state.isLoaded) {
    markStale(textChannelRef);
    // A text channel without a summary that isn't a DM's or a server
    // channel's is most likely a thread the user isn't in, whose server's
    // threads haven't loaded. Its summary is still fetched, since summaries
    // from unreachable hosts may be missing.
    return isNew && (summary !== undefined || isServerOrDm);
  }
  if (message.deleted_at !== null) {
    if (isLaterPosition(message, summary.read_message)) {
      markStale(textChannelRef);
    }
    return false;
  }
  if (!isLaterPosition(message, summary.latest_message)) return false;
  const isUnread = !isOwn && isLaterPosition(message, summary.read_message);
  setSummary({
    ...summary,
    latest_message: { id: message.id, created_at: message.created_at },
    unread_count: isUnread
      ? Math.min(summary.unread_count + 1, UNREAD_COUNT_LIMIT)
      : summary.unread_count,
  });
  return isUnread && isNew;
}

// Changes with each account, so work started for one stops there
let generation = 0;
// Text channels whose summaries are being fetched, one fetch at a time each
let refreshingKeys = new Set<ResourceKey<TextChannelId>>();
// Text channels where this client failed to move the position, so their next
// fetch takes the host's position over the one here
let failedMarkKeys = new Set<ResourceKey<TextChannelId>>();
// The last position each text channel was marked read to, so marking it again
// sends nothing, as when it has no summary to check
let markedByKey = new Map<ResourceKey<TextChannelId>, MessagePosition>();
// When each text channel's position was last removed, as on leaving a
// thread, by a count of removals, so that replies from before don't restore it
let removals = 0;
let removedAtByKey = new Map<ResourceKey<TextChannelId>, number>();

function isRemovedSince(key: ResourceKey<TextChannelId>, since: number) {
  return (removedAtByKey.get(key) ?? 0) > since;
}

/** Has every summary loaded again, after any load in progress. */
export function markReadPositionsForReload(): void {
  setState(readPositionsAtom, { isReloadNeeded: true });
}

/**
 * Loads every summary, as when the account connects, replacing those it had,
 * since leaving drops positions. Channels that change meanwhile are fetched
 * again after.
 */
export const loadReadPositions = Effect.fn("ReadPositions.load")(function* () {
  const started = generation;
  const removedBefore = removals;
  setState(readPositionsAtom, {
    isLoaded: false,
    isReloadNeeded: false,
    staleByTextChannelKey: {},
  });
  const reply = yield* request({ type: "read_positions_get_all" }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        reportRunelinkFailure("warn", "Failed to load read positions", error);
        return null;
      })
    )
  );
  if (generation !== started) return;
  if (reply === null) {
    // Keep the summaries from before, with updates applied to them again
    setState(readPositionsAtom, { isLoaded: true });
    return;
  }
  setState(readPositionsAtom, {
    isLoaded: true,
    summaryByTextChannelKey: Object.fromEntries(
      reply.data.flatMap((summary) => {
        const key = resourceKey(summary.text_channel_ref);
        return isRemovedSince(key, removedBefore) ? [] : [[key, summary]];
      })
    ),
  });
});

/**
 * Fetches a stale summary until updates stop marking it stale meanwhile, so
 * an older reply never replaces a newer one. Stops while every summary loads,
 * since it would fetch over and over until then; one still stale is fetched
 * after.
 */
const refreshSummary = Effect.fn("ReadPositions.refreshSummary")(function* (
  textChannelRef: TextChannelRef,
  started: number
) {
  const key = resourceKey(textChannelRef);
  const isStillStale = () =>
    generation === started &&
    key in getState(readPositionsAtom).staleByTextChannelKey;
  while (getState(readPositionsAtom).isLoaded && isStillStale()) {
    setState(readPositionsAtom, (state) => ({
      staleByTextChannelKey: omitRecordKeys(state.staleByTextChannelKey, [key]),
    }));
    const removedBefore = removals;
    const reply = yield* request({
      type: "read_positions_get_by_text_channel",
      data: { text_channel_ref: textChannelRef },
    }).pipe(
      // None, as in a thread the user isn't in
      Effect.catchTags({ RunelinkNotFoundError: () => Effect.succeed(null) })
    );
    if (generation !== started) return;
    // An update may have marked it stale again after the removal
    if (isRemovedSince(key, removedBefore)) continue;
    if (reply === null) {
      // Marking messages read there failed, as the user isn't in it
      failedMarkKeys.delete(key);
      // Fetched again if marked stale meanwhile
      continue;
    }
    const current = getState(readPositionsAtom).summaryByTextChannelKey[key];
    setSummary(reply.data);
    // Keep a position that moved or marks added while this one loaded,
    // unless moving there failed, fetching again if the count can't follow
    const isUncounted =
      !failedMarkKeys.delete(key) &&
      current !== undefined &&
      moveReadPosition(textChannelRef, summaryPosition(current));
    if (
      isUncounted ||
      (current !== undefined &&
        isLaterPosition(current.latest_message, reply.data.latest_message))
    ) {
      markStale(textChannelRef);
    }
  }
});

/** Fetches the summaries that updates couldn't keep current. */
export const refreshStaleReadPositions = Effect.fn("ReadPositions.refresh")(
  function* () {
    const started = generation;
    const refreshing = refreshingKeys;
    const stale = Object.values(
      getState(readPositionsAtom).staleByTextChannelKey
    ).filter((textChannelRef) => !refreshing.has(resourceKey(textChannelRef)));
    for (const textChannelRef of stale) {
      refreshing.add(resourceKey(textChannelRef));
    }
    yield* Effect.forEach(
      stale,
      (textChannelRef) =>
        refreshSummary(textChannelRef, started).pipe(
          // Such as for a channel the account has left since
          Effect.catch((error) =>
            Effect.sync(() => {
              reportRunelinkFailure(
                "warn",
                "Failed to refresh a read position",
                error
              );
            })
          ),
          Effect.ensuring(
            Effect.sync(() => refreshing.delete(resourceKey(textChannelRef)))
          )
        ),
      { concurrency: 4, discard: true }
    );
  }
);

/** Loads the read position of a thread just joined, unless it is loaded. */
export const loadJoinedReadPosition = Effect.fn("ReadPositions.loadJoined")(
  function* (textChannelRef: TextChannelRef) {
    const started = generation;
    const removedBefore = removals;
    const key = resourceKey(textChannelRef);
    if (key in getState(readPositionsAtom).summaryByTextChannelKey) return;
    const reply = yield* request({
      type: "read_positions_get_by_text_channel",
      data: { text_channel_ref: textChannelRef },
    });
    if (
      generation !== started ||
      isRemovedSince(key, removedBefore) ||
      key in getState(readPositionsAtom).summaryByTextChannelKey
    ) {
      return;
    }
    setSummary(reply.data);
  }
);

/** Marks a text channel read up to a message, unless it already is. */
export const markRead = Effect.fn("ReadPositions.markRead")(function* (
  textChannelRef: TextChannelRef,
  message: MessagePosition
) {
  const started = generation;
  const removedBefore = removals;
  const key = resourceKey(textChannelRef);
  const state = getState(readPositionsAtom);
  const summary = state.summaryByTextChannelKey[key];
  if (
    isOutsideThread(state, textChannelRef) ||
    !isLaterPosition(message, markedByKey.get(key) ?? null) ||
    (summary !== undefined && !isLaterPosition(message, summary.read_message))
  ) {
    return;
  }
  markedByKey.set(key, message);
  // A count this leaves unknown is fetched once the host has the position, or
  // it would count from the old one
  const isCountUnknown = moveReadPosition(textChannelRef, {
    message,
    marks: [],
  });
  const reply = yield* request({
    type: "read_positions_set",
    data: { message_ref: { host: textChannelRef.host, id: message.id } },
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        // Go back to the host's position, so the messages can be marked again
        if (generation === started && !isRemovedSince(key, removedBefore)) {
          failedMarkKeys.add(key);
          markStale(textChannelRef);
          if (markedByKey.get(key) === message) markedByKey.delete(key);
        }
        reportRunelinkFailure("warn", "Failed to mark messages read", error);
        return null;
      })
    )
  );
  // Nor restore a position left meanwhile
  if (
    reply === null ||
    generation !== started ||
    isRemovedSince(key, removedBefore)
  ) {
    return;
  }
  applyReadPositions([reply.data]);
  if (isCountUnknown) markStale(textChannelRef);
});

/**
 * Marks one message read on its own, as a post's starter on opening the post,
 * unless it already is. The unread count is fetched after, as it doesn't have
 * the message if its post is closed, which this client may not know yet.
 */
export const markMessageRead = Effect.fn("ReadPositions.markMessageRead")(
  function* (textChannelRef: TextChannelRef, message: MessagePosition) {
    const started = generation;
    const removedBefore = removals;
    const key = resourceKey(textChannelRef);
    const state = getState(readPositionsAtom);
    const summary = state.summaryByTextChannelKey[key];
    if (
      !state.isLoaded ||
      summary === undefined ||
      isReadAt(summaryPosition(summary), message)
    ) {
      return;
    }
    setSummary({
      ...summary,
      read_marks: mergeReadPositions(summaryPosition(summary), {
        message: null,
        marks: [message],
      }).marks,
    });
    const reply = yield* request({
      type: "read_positions_mark",
      data: { message_ref: { host: textChannelRef.host, id: message.id } },
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          // Go back to the host's position, so the message can be marked again
          if (generation === started && !isRemovedSince(key, removedBefore)) {
            failedMarkKeys.add(key);
            markStale(textChannelRef);
          }
          reportRunelinkFailure("warn", "Failed to mark a message read", error);
          return null;
        })
      )
    );
    if (
      reply === null ||
      generation !== started ||
      isRemovedSince(key, removedBefore)
    ) {
      return;
    }
    applyReadPositions([reply.data]);
    markStale(textChannelRef);
  }
);

/** Marks a forum read, with the posts the user is in. */
export const markForumRead = Effect.fn("ReadPositions.markForumRead")(
  function* (channel: Pick<ServerChannel, "host" | "id">) {
    yield* Effect.forEach(
      summariesOfChannel(getState(readPositionsAtom), channel),
      ({ text_channel_ref, latest_message }) =>
        latest_message === null
          ? Effect.void
          : markRead(text_channel_ref, latest_message),
      { concurrency: 4, discard: true }
    );
  }
);

/**
 * Fetches the unread counts that archiving or reopening a thread changes: its
 * own, and its parent's, which leaves out closed posts.
 */
export function noteThreadArchival(
  thread: Pick<ServerThread, "host" | "id" | "parent_channel_id">
): void {
  for (const summary of summariesOfChannel(getState(readPositionsAtom), {
    host: thread.host,
    id: thread.parent_channel_id,
  })) {
    if (summary.thread_id === null || summary.thread_id === thread.id) {
      markStale(summary.text_channel_ref);
    }
  }
}

/** Drops positions the user no longer has, as in threads they left. */
export function removeReadPositions(
  textChannelRefs: readonly TextChannelRef[]
): void {
  const keys = textChannelRefs.map((ref) => resourceKey(ref));
  removals += 1;
  for (const key of keys) {
    failedMarkKeys.delete(key);
    markedByKey.delete(key);
    removedAtByKey.set(key, removals);
  }
  setState(readPositionsAtom, (state) => ({
    summaryByTextChannelKey: omitRecordKeys(
      state.summaryByTextChannelKey,
      keys
    ),
    staleByTextChannelKey: omitRecordKeys(state.staleByTextChannelKey, keys),
  }));
}

bindStoreToActiveAccount(() => {
  generation += 1;
  refreshingKeys = new Set();
  failedMarkKeys = new Set();
  markedByKey = new Map();
  removedAtByKey = new Map();
  setState(readPositionsAtom, initialState);
  setNewMessages(null);
  showFirstUnread(null);
});
