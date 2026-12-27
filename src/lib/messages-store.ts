import {
  cancelChannelNavigationPrefetch,
  takeChannelNavigationPrefetch,
} from "@/lib/channel-navigation-hints";
import { mergeMessages } from "./message-cache";
import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type {
  Message,
  MessageId,
  MessagePage,
  MessageRef,
  NewMessage,
  ResourceKey,
  ServerThread,
  TextChannelId,
  TextChannelRef,
} from "@runelink/sdk";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import {
  appAtomRegistry,
  getState,
  setState,
  stateAtom,
} from "@/lib/atom-registry";
import { messageComposerAtom } from "@/lib/message-composer-store";
import {
  messageScrollAtom,
  setScrollPosition,
} from "@/lib/message-scroll-store";
import { storePostStarter } from "@/lib/post-starters-store";
import { omitRecordKeys } from "@/lib/record";
import { requestFailureMessage } from "@/lib/request-failure";
import { request } from "@/lib/runelink-session";
import type { RequestFailure, RunelinkSession } from "@/lib/runelink-session";
import {
  bindStoreToActiveAccount,
  bindStoreToSocket,
} from "@/lib/runelink-store-utils";
import { applyReadPositions } from "@/lib/read-positions-store";
import { forgetChannelTyping } from "@/lib/typing-store";
import { cacheMessageAuthors } from "@/lib/users-store";

// The one contiguous run of a text channel's history that is loaded and
// shown, from once its first page loads. It grows by pages at either end, and
// moves to jump to a message or back to the newest.
export type MessageWindow = {
  // The oldest message shown, which the next older page starts before, or
  // null once there are no older messages
  before: MessageId | null;
  // The newest message shown while there are newer ones, which the next newer
  // page starts after, or null when it reaches the newest message
  after: MessageId | null;
  // Older pages loaded since the window last moved
  olderPageCount: number;
  olderError: string | null;
  newerError: string | null;
};

// A move of a text channel's window that is loading: to a message, or to
// the newest messages for a null target. Its identity tells it apart from a
// later move.
export type MessageWindowJump = { target: MessageId | null };

// The messages around where the reader is, which unloading keeps. Null ends
// keep everything loaded on that side.
export type MessagesInView = {
  oldest: MessageId | null;
  newest: MessageId | null;
};

type MessagesState = {
  messagesByTextChannelKey: Record<
    ResourceKey<TextChannelId>,
    readonly Message[]
  >;
  isLoadingByTextChannelKey: Record<ResourceKey<TextChannelId>, boolean>;
  errorByTextChannelKey: Record<ResourceKey<TextChannelId>, string | null>;
  windowByTextChannelKey: Record<ResourceKey<TextChannelId>, MessageWindow>;
  jumpByTextChannelKey: Record<ResourceKey<TextChannelId>, MessageWindowJump>;
};

const initialState: MessagesState = {
  messagesByTextChannelKey: {},
  isLoadingByTextChannelKey: {},
  errorByTextChannelKey: {},
  windowByTextChannelKey: {},
  jumpByTextChannelKey: {},
};

// How long a text channel's reader stays in one place before the messages far
// from it are unloaded. Change it to try other delays.
export const MESSAGE_UNLOAD_DELAY_MS = 30_000;

export const messagesAtom = stateAtom(initialState);

type PendingLoads = Map<
  ResourceKey<TextChannelId>,
  Deferred.Deferred<void, RequestFailure>
>;
// Resetting or removing a channel drops its loads, which then leave the cache
// alone, so that an old account's or channel's reply cannot fill its
// successor's.
const pendingLatest: PendingLoads = new Map();
const pendingOlder: PendingLoads = new Map();
const pendingNewer: PendingLoads = new Map();
// Text channels whose window reached the newest message when the socket closed,
// and that message, until their latest messages are fetched again. Any sent
// since are missing.
const behind = new Map<ResourceKey<TextChannelId>, MessageId>();
// Each text channel's messages last in view, and the wait to unload the rest
// while there is one
type Unload = {
  inView: MessagesInView;
  timer: ReturnType<typeof setTimeout> | null;
};
const unloads = new Map<ResourceKey<TextChannelId>, Unload>();

// Runs `load` for a text channel unless it is already running. Concurrent
// callers, such as a hover prefetch and opening the channel, share it. The
// load is given whether it is still the channel's, and calls `finish` right
// before using what it loaded, which says the same. Finishing ends sharing
// first, so a load that what it stores asks for, such as the next older page,
// runs anew.
function shareLoad(
  pending: PendingLoads,
  textChannelKey: ResourceKey<TextChannelId>,
  load: (
    isCurrent: () => boolean,
    finish: () => boolean
  ) => Effect.Effect<void, RequestFailure, RunelinkSession>
): Effect.Effect<void, RequestFailure, RunelinkSession> {
  // Uninterruptible until the shared load is running, so it is never
  // registered without starting
  return Effect.uninterruptibleMask((restore) =>
    Effect.suspend(() => {
      const running = pending.get(textChannelKey);
      if (running) return restore(Deferred.await(running));
      const done: Deferred.Deferred<void, RequestFailure> =
        Deferred.makeUnsafe();
      pending.set(textChannelKey, done);
      const isCurrent = () => pending.get(textChannelKey) === done;
      const finish = () => {
        if (!isCurrent()) return false;
        pending.delete(textChannelKey);
        return true;
      };
      const shared = load(isCurrent, finish).pipe(
        Effect.ensuring(Effect.sync(finish))
      );
      // Detached, so a caller that stops waiting does not cancel the load for
      // the others
      return Effect.forkDetach(Deferred.into(shared, done), {
        startImmediately: true,
      }).pipe(Effect.andThen(restore(Deferred.await(done))));
    })
  );
}

function failureMessage(
  cause: Cause.Cause<RequestFailure>,
  fallback: string
): string {
  return Option.match(Cause.findErrorOption(cause), {
    onNone: () => fallback,
    onSome: requestFailureMessage,
  });
}

/**
 * The messages to show from those loaded from a text channel: its window.
 * Ones received live outside it, such as edits of older messages or new
 * messages while it isn't at the newest, wait for their page, and none show
 * until the first page loads.
 */
export function windowMessages(
  messages: readonly Message[],
  window: Pick<MessageWindow, "before" | "after"> | undefined
): readonly Message[] {
  if (window === undefined) return [];
  const oldest =
    window.before === null
      ? 0
      : messages.findIndex((message) => message.id === window.before);
  const newest =
    window.after === null
      ? messages.length - 1
      : messages.findIndex((message) => message.id === window.after);
  if (oldest <= 0 && newest === messages.length - 1) return messages;
  return messages.slice(Math.max(oldest, 0), newest + 1);
}

// The window a page loads on its own. A page that is empty or ends at its own
// cursor has nothing further to page from on that side, even if it says
// there's more.
function pageWindow(
  page: MessagePage,
  cursor: { before?: MessageId; after?: MessageId } = {}
): Pick<MessageWindow, "before" | "after"> {
  const oldest = page.messages.at(-1)?.id;
  const newest = page.messages.at(0)?.id;
  return {
    before:
      page.has_more_before && oldest !== undefined && oldest !== cursor.before
        ? oldest
        : null,
    after:
      page.has_more_after && newest !== undefined && newest !== cursor.after
        ? newest
        : null,
  };
}

function newWindow(
  bounds: Pick<MessageWindow, "before" | "after">
): MessageWindow {
  return { ...bounds, olderPageCount: 0, olderError: null, newerError: null };
}

function storeMessages(
  textChannelKey: ResourceKey<TextChannelId>,
  messages: readonly Message[]
): void {
  cacheMessageAuthors(messages);
  setState(messagesAtom, (state) => ({
    messagesByTextChannelKey: {
      ...state.messagesByTextChannelKey,
      [textChannelKey]: mergeMessages(
        state.messagesByTextChannelKey[textChannelKey] ?? [],
        messages
      ),
    },
  }));
}

function updateWindow(
  textChannelKey: ResourceKey<TextChannelId>,
  update: (window: MessageWindow) => MessageWindow
): void {
  setState(messagesAtom, (state) => {
    const window = state.windowByTextChannelKey[textChannelKey];
    if (window === undefined) return {};
    const updated = update(window);
    return updated === window
      ? {}
      : {
          windowByTextChannelKey: {
            ...state.windowByTextChannelKey,
            [textChannelKey]: updated,
          },
        };
  });
}

// Pages in flight from a window's ends would land beside messages that are no
// longer there.
function dropPageLoads(textChannelKey: ResourceKey<TextChannelId>): void {
  pendingOlder.delete(textChannelKey);
  pendingNewer.delete(textChannelKey);
}

function cancelUnload(textChannelKey: ResourceKey<TextChannelId>): void {
  const unload = unloads.get(textChannelKey);
  if (unload?.timer != null) clearTimeout(unload.timer);
  unloads.delete(textChannelKey);
}

// Unloads a text channel's messages away from those in view once the reader
// stays put
function scheduleUnload(
  textChannelKey: ResourceKey<TextChannelId>,
  inView: MessagesInView
): void {
  cancelUnload(textChannelKey);
  const unload: Unload = {
    inView,
    timer: setTimeout(() => {
      unload.timer = null;
      unloadMessagesOutOfView(textChannelKey, unload.inView);
    }, MESSAGE_UNLOAD_DELAY_MS),
  };
  unloads.set(textChannelKey, unload);
}

// Waits to unload again once a wait has run out without unloading anything
// lasting, such as while a jump was loading or for messages that arrived
// since
function resumeUnload(textChannelKey: ResourceKey<TextChannelId>): void {
  const unload = unloads.get(textChannelKey);
  if (unload !== undefined && unload.timer === null) {
    scheduleUnload(textChannelKey, unload.inView);
  }
}

function clearJump(textChannelKey: ResourceKey<TextChannelId>): void {
  setState(messagesAtom, (state) =>
    textChannelKey in state.jumpByTextChannelKey
      ? {
          jumpByTextChannelKey: omitRecordKeys(state.jumpByTextChannelKey, [
            textChannelKey,
          ]),
        }
      : {}
  );
}

/**
 * Stops a text channel's jump to a message that is still loading, such as
 * once the reader goes to another message. A jump to the newest messages
 * goes on.
 */
export function cancelJumpToMessage(textChannelRef: TextChannelRef): void {
  const textChannelKey = resourceKey(textChannelRef);
  const jump = getState(messagesAtom).jumpByTextChannelKey[textChannelKey];
  if (jump?.target == null) return;
  clearJump(textChannelKey);
  resumeUnload(textChannelKey);
}

// Fetches the latest messages of a text channel that fell behind after
// `newest`. If more than a page is missing or this fails, its window ends
// there, with newer pages to load.
function catchUp(
  textChannelRef: TextChannelRef,
  newest: MessageId
): Effect.Effect<void, RequestFailure, RunelinkSession> {
  const textChannelKey = resourceKey(textChannelRef);
  function endWindow(newerError: string | null) {
    updateWindow(textChannelKey, (window) =>
      // Already ends earlier if it was unloaded since
      window.after === null ? { ...window, after: newest, newerError } : window
    );
  }
  const load = Effect.fn("Messages.catchUp")(
    function* (_isCurrent: () => boolean, finish: () => boolean) {
      const page = (yield* request({
        type: "messages_get_by_text_channel",
        data: { text_channel_ref: textChannelRef },
      })).data;
      if (!finish()) return;
      behind.delete(textChannelKey);
      storeMessages(textChannelKey, page.messages);
      if (
        page.has_more_before &&
        !page.messages.some((message) => message.id === newest)
      ) {
        endWindow(null);
      }
    },
    (effect, _isCurrent, finish) =>
      effect.pipe(
        Effect.onError((cause) =>
          Effect.sync(() => {
            if (!finish()) return;
            behind.delete(textChannelKey);
            endWindow(failureMessage(cause, "Failed to load newer messages"));
          })
        )
      )
  );
  return shareLoad(pendingLatest, textChannelKey, load);
}

// Loads a text channel's latest messages once, and again after reconnecting.
export function fetchLatestMessages(
  textChannelRef: TextChannelRef
): Effect.Effect<void, RequestFailure, RunelinkSession> {
  const textChannelKey = resourceKey(textChannelRef);
  return Effect.suspend(() => {
    if (textChannelKey in getState(messagesAtom).windowByTextChannelKey) {
      const newest = behind.get(textChannelKey);
      return newest === undefined
        ? Effect.void
        : catchUp(textChannelRef, newest);
    }
    const load = Effect.fn("Messages.fetchLatest")(
      function* (isCurrent: () => boolean, finish: () => boolean) {
        const prefetch = takeChannelNavigationPrefetch(textChannelRef);
        setState(messagesAtom, (currentState) => ({
          // Register the channel before requesting history so updates received
          // during the first fetch are retained and merged with its response.
          messagesByTextChannelKey: {
            ...currentState.messagesByTextChannelKey,
            [textChannelKey]:
              currentState.messagesByTextChannelKey[textChannelKey] ?? [],
          },
          isLoadingByTextChannelKey: {
            ...currentState.isLoadingByTextChannelKey,
            [textChannelKey]: true,
          },
          errorByTextChannelKey: {
            ...currentState.errorByTextChannelKey,
            [textChannelKey]: null,
          },
        }));
        const prefetched = yield* prefetch;
        if (!isCurrent()) return;
        const page =
          prefetched?.page ??
          (yield* request({
            type: "messages_get_by_text_channel",
            data: { text_channel_ref: textChannelRef },
          })).data;
        if (!finish()) return;

        const messages = [...page.messages, ...(prefetched?.updates ?? [])];
        cacheMessageAuthors(messages);
        setState(messagesAtom, (currentState) => ({
          messagesByTextChannelKey: {
            ...currentState.messagesByTextChannelKey,
            [textChannelKey]: mergeMessages(
              currentState.messagesByTextChannelKey[textChannelKey] ?? [],
              messages
            ),
          },
          isLoadingByTextChannelKey: {
            ...currentState.isLoadingByTextChannelKey,
            [textChannelKey]: false,
          },
          windowByTextChannelKey: {
            ...currentState.windowByTextChannelKey,
            [textChannelKey]: newWindow(pageWindow(page)),
          },
        }));
      },
      (effect, _isCurrent, finish) =>
        effect.pipe(
          Effect.onError((cause) =>
            Effect.sync(() => {
              if (!finish()) return;
              setState(messagesAtom, (currentState) => ({
                isLoadingByTextChannelKey: {
                  ...currentState.isLoadingByTextChannelKey,
                  [textChannelKey]: false,
                },
                errorByTextChannelKey: {
                  ...currentState.errorByTextChannelKey,
                  [textChannelKey]: failureMessage(
                    cause,
                    "Failed to load channel messages"
                  ),
                },
              }));
            })
          )
        )
    );
    return shareLoad(pendingLatest, textChannelKey, load);
  });
}

// Loads the page of messages past one end of a text channel's window, while
// there are more that way. Reaching the newest shows the messages received
// live past it too.
function fetchPage(
  textChannelRef: TextChannelRef,
  side: "older" | "newer"
): Effect.Effect<void, RequestFailure, RunelinkSession> {
  const textChannelKey = resourceKey(textChannelRef);
  const isOlder = side === "older";
  const end = isOlder ? "before" : "after";
  const errorField = isOlder ? "olderError" : "newerError";
  return Effect.suspend(() => {
    const cursor =
      getState(messagesAtom).windowByTextChannelKey[textChannelKey]?.[end];
    if (cursor == null) return Effect.void;
    const pageCursor = isOlder ? { before: cursor } : { after: cursor };
    const load = Effect.fn(
      isOlder ? "Messages.fetchOlder" : "Messages.fetchNewer"
    )(
      function* (_isCurrent: () => boolean, finish: () => boolean) {
        updateWindow(textChannelKey, (current) =>
          current[errorField] === null
            ? current
            : { ...current, [errorField]: null }
        );
        const page = (yield* request({
          type: "messages_get_by_text_channel",
          data: { text_channel_ref: textChannelRef, ...pageCursor },
        })).data;
        if (!finish()) return;
        storeMessages(textChannelKey, page.messages);
        updateWindow(textChannelKey, (current) => ({
          ...current,
          [end]: pageWindow(page, pageCursor)[end],
          [errorField]: null,
          olderPageCount: current.olderPageCount + (isOlder ? 1 : 0),
        }));
      },
      (effect, _isCurrent, finish) =>
        effect.pipe(
          Effect.onError((cause) =>
            Effect.sync(() => {
              if (!finish()) return;
              updateWindow(textChannelKey, (current) => ({
                ...current,
                [errorField]: failureMessage(
                  cause,
                  `Failed to load ${side} messages`
                ),
              }));
            })
          )
        )
    );
    return shareLoad(
      isOlder ? pendingOlder : pendingNewer,
      textChannelKey,
      load
    );
  });
}

// Loads the page before the oldest message in a text channel's window, once
// its first page is loaded.
export function fetchOlderMessages(
  textChannelRef: TextChannelRef
): Effect.Effect<void, RequestFailure, RunelinkSession> {
  return fetchPage(textChannelRef, "older");
}

// Loads the page after the newest message in a text channel's window, while
// it doesn't reach the newest message.
export function fetchNewerMessages(
  textChannelRef: TextChannelRef
): Effect.Effect<void, RequestFailure, RunelinkSession> {
  return fetchPage(textChannelRef, "newer");
}

// Why a jump failed, for people. A message the host doesn't have in the
// channel is a bad request.
function jumpFailureMessage(
  cause: Cause.Cause<RequestFailure>,
  target: MessageId | null
): string {
  const error = cause.pipe(Cause.findErrorOption, Option.getOrUndefined);
  if (
    target !== null &&
    (error?._tag === "RunelinkBadRequestError" ||
      error?._tag === "RunelinkNotFoundError")
  ) {
    return "The linked message could not be found.";
  }
  return error === undefined
    ? "Failed to load messages"
    : requestFailureMessage(error);
}

/**
 * Moves a loaded text channel's window to a message and the messages around
 * it, or to the newest messages for a null target, and unloads the rest. The
 * window stays as it was until the page lands, and a later jump supersedes
 * this one. Gives why it failed, if it did.
 */
export const jumpToMessage = Effect.fn("Messages.jumpTo")(function* (
  textChannelRef: TextChannelRef,
  target: MessageId | null
) {
  const textChannelKey = resourceKey(textChannelRef);
  if (!(textChannelKey in getState(messagesAtom).windowByTextChannelKey)) {
    return null;
  }
  const jump: MessageWindowJump = { target };
  setState(messagesAtom, (state) => ({
    jumpByTextChannelKey: {
      ...state.jumpByTextChannelKey,
      [textChannelKey]: jump,
    },
  }));
  const exit = yield* Effect.exit(
    request({
      type: "messages_get_by_text_channel",
      data: {
        text_channel_ref: textChannelRef,
        ...(target === null ? {} : { around: target }),
      },
    })
  );
  // Removing the channel or resetting drops the jump too.
  if (getState(messagesAtom).jumpByTextChannelKey[textChannelKey] !== jump) {
    return null;
  }
  function fail(error: string) {
    clearJump(textChannelKey);
    resumeUnload(textChannelKey);
    return error;
  }
  if (exit._tag === "Failure") {
    return fail(jumpFailureMessage(exit.cause, target));
  }
  const page = exit.value.data;
  const merged = mergeMessages(
    getState(messagesAtom).messagesByTextChannelKey[textChannelKey] ?? [],
    page.messages
  );
  // Missing such as from a host that pages from the newest instead. A
  // deletion received while the page loaded counts too.
  const targetMessage = page.messages.some((message) => message.id === target)
    ? merged.find((message) => message.id === target)
    : undefined;
  if (target !== null && targetMessage === undefined) {
    return fail("The linked message could not be found.");
  }
  if (targetMessage !== undefined && targetMessage.deleted_at !== null) {
    return fail("The linked message has been deleted.");
  }
  dropPageLoads(textChannelKey);
  pendingLatest.delete(textChannelKey);
  behind.delete(textChannelKey);
  cancelUnload(textChannelKey);
  cacheMessageAuthors(page.messages);
  const bounds = pageWindow(page);
  // At the newest messages, the reader follows them. Set first, for the
  // render the window's move starts.
  if (target === null) setScrollPosition(textChannelKey, null);
  setState(messagesAtom, (state) => ({
    messagesByTextChannelKey: {
      ...state.messagesByTextChannelKey,
      [textChannelKey]: windowMessages(merged, bounds),
    },
    windowByTextChannelKey: {
      ...state.windowByTextChannelKey,
      [textChannelKey]: newWindow(bounds),
    },
    jumpByTextChannelKey: omitRecordKeys(state.jumpByTextChannelKey, [
      textChannelKey,
    ]),
  }));
  return null;
});

// Unloads a text channel's messages outside those in view, shrinking its
// window to them. Messages in view that are no longer loaded, such as after a
// jump, leave it alone.
function unloadMessagesOutOfView(
  textChannelKey: ResourceKey<TextChannelId>,
  inView: MessagesInView
): void {
  const state = getState(messagesAtom);
  const window = state.windowByTextChannelKey[textChannelKey];
  const loaded = state.messagesByTextChannelKey[textChannelKey];
  // A jump replaces the window anyway, and may need what arrived meanwhile.
  if (
    window === undefined ||
    loaded === undefined ||
    textChannelKey in state.jumpByTextChannelKey
  ) {
    return;
  }
  const shown = windowMessages(loaded, window);
  const oldest =
    inView.oldest === null
      ? 0
      : shown.findIndex((message) => message.id === inView.oldest);
  const newest =
    inView.newest === null
      ? shown.length - 1
      : shown.findIndex((message) => message.id === inView.newest);
  if (oldest < 0 || newest < oldest) return;
  const trimsOlder = oldest > 0;
  const trimsNewer = newest < shown.length - 1;
  if (!trimsOlder && !trimsNewer && shown.length === loaded.length) return;
  // A page in flight may need messages received live past the window, such
  // as deletions, which this drops too, so it's asked for again.
  if (shown[oldest] !== loaded[0]) pendingOlder.delete(textChannelKey);
  if (shown[newest] !== loaded.at(-1)) pendingNewer.delete(textChannelKey);
  const bounds = {
    before: trimsOlder ? (shown[oldest]?.id ?? null) : window.before,
    after: trimsNewer ? (shown[newest]?.id ?? null) : window.after,
  };
  setState(messagesAtom, (current) => ({
    messagesByTextChannelKey: {
      ...current.messagesByTextChannelKey,
      [textChannelKey]: windowMessages(loaded, bounds),
    },
    windowByTextChannelKey: {
      ...current.windowByTextChannelKey,
      [textChannelKey]: {
        ...window,
        ...bounds,
        olderError: trimsOlder ? null : window.olderError,
        newerError: trimsNewer ? null : window.newerError,
      },
    },
  }));
}

/**
 * Notes which of a text channel's messages are around where its reader is.
 * Once the reader stays put for `MESSAGE_UNLOAD_DELAY_MS`, the messages
 * further away are unloaded, whether or not the channel is still open. Only
 * the reader moving restarts the wait, not messages loading or arriving.
 */
export function noteMessagesInView(
  textChannelRef: TextChannelRef,
  inView: MessagesInView,
  hasReaderMoved: boolean
): void {
  const textChannelKey = resourceKey(textChannelRef);
  const unload = unloads.get(textChannelKey);
  // Waits again once a wait ran out, such as for a page that landed since
  if (
    unload === undefined ||
    unload.timer === null ||
    (hasReaderMoved &&
      (unload.inView.oldest !== inView.oldest ||
        unload.inView.newest !== inView.newest))
  ) {
    scheduleUnload(textChannelKey, inView);
  } else {
    unload.inView = inView;
  }
}

/**
 * Unloads messages that arrive live outside a text channel's window again
 * after a while, such as in a channel left while reading older messages.
 */
export function noteMessageReceived(
  textChannelKey: ResourceKey<TextChannelId>
): void {
  resumeUnload(textChannelKey);
}

// What opening a text channel loads: its latest messages and the page before
// them, so that scrolling up starts with messages ready. Hovering a channel
// loads the same ahead of opening it. Opening again, such as after
// reconnecting, retries pages that failed.
export const loadOpenedMessages = Effect.fn("Messages.loadOpened")(function* (
  textChannelRef: TextChannelRef
) {
  yield* fetchLatestMessages(textChannelRef);
  const window =
    getState(messagesAtom).windowByTextChannelKey[resourceKey(textChannelRef)];
  if (window === undefined) return;
  if (window.olderPageCount === 0 || window.olderError !== null) {
    yield* fetchOlderMessages(textChannelRef);
  }
  if (window.newerError !== null) {
    yield* fetchNewerMessages(textChannelRef);
  }
});

export const createMessage = Effect.fn("Messages.create")(function* (
  textChannelRef: TextChannelRef,
  newMessage: NewMessage
) {
  const { data: message } = yield* request({
    type: "messages_create",
    data: {
      text_channel_ref: textChannelRef,
      new_message: newMessage,
      // Sending from the open channel reads what came before
      mark_read: true,
    },
  }).pipe(
    Effect.tap(({ data }) =>
      Effect.sync(() => {
        // The host moves the position too, which may come after the reply.
        applyReadPositions([
          { text_channel_ref: textChannelRef, message: data, marks: [] },
        ]);
      })
    ),
    // An earlier try sent it, though its reply was lost. Its update may have
    // been too, as when the connection between the user's host and the
    // channel's dropped, so it loads here. If that fails, so does this, since
    // trying again is safe.
    Effect.catchTag("RunelinkDuplicateMessageError", ({ messageRef }) =>
      request({
        type: "messages_get_by_id",
        data: { message_ref: messageRef },
      })
    )
  );

  storeMessages(resourceKey(textChannelRef), [message]);
  return message;
});

// Messages this client is deleting, whose deletion updates can arrive before
// the reply
const deletingMessages = new Set<ResourceKey<MessageId>>();

export function isDeletingMessage(messageRef: MessageRef): boolean {
  return deletingMessages.has(resourceKey(messageRef));
}

export const deleteMessage = Effect.fn("Messages.delete")(function* (
  message: Message
) {
  const key = resourceKey(message);
  deletingMessages.add(key);
  const reply = yield* request({
    type: "messages_delete",
    data: { message_ref: { host: message.host, id: message.id } },
  }).pipe(Effect.ensuring(Effect.sync(() => deletingMessages.delete(key))));

  const textChannelKey = resourceKey(textChannelRefOf(reply.data));
  if (textChannelKey in getState(messagesAtom).messagesByTextChannelKey) {
    storeMessages(textChannelKey, [reply.data]);
  } else {
    // In a forum, whose messages start its posts
    storePostStarter(reply.data);
  }
});

/**
 * Forgets a deleted thread on the message it started, which hosts don't send
 * again.
 */
export function forgetStartedThread(
  thread: Pick<ServerThread, "host" | "id">
): void {
  const updates: Record<ResourceKey<TextChannelId>, readonly Message[]> = {};
  for (const [key, messages] of Rec.toEntries(
    getState(messagesAtom).messagesByTextChannelKey
  )) {
    const index = messages.findIndex(
      (message) =>
        message.host === thread.host && message.thread_id === thread.id
    );
    const starter = messages[index];
    if (starter === undefined) continue;
    const next = [...messages];
    next[index] = { ...starter, thread_id: null };
    updates[key] = next;
  }
  // Nothing to notify of, as for a starter that isn't loaded
  if (Object.keys(updates).length === 0) return;
  setState(messagesAtom, (state) => ({
    messagesByTextChannelKey: { ...state.messagesByTextChannelKey, ...updates },
  }));
}

/** Removes everything loaded for text channels that are gone. */
export function removeTextChannelState(
  textChannelKeys: readonly ResourceKey<TextChannelId>[]
): void {
  forgetChannelTyping(textChannelKeys);
  // Loads in flight are stale, and loading the channel again starts new ones.
  for (const textChannelKey of textChannelKeys) {
    pendingLatest.delete(textChannelKey);
    behind.delete(textChannelKey);
    dropPageLoads(textChannelKey);
    cancelUnload(textChannelKey);
  }
  setState(messagesAtom, (state) => ({
    messagesByTextChannelKey: omitRecordKeys(
      state.messagesByTextChannelKey,
      textChannelKeys
    ),
    isLoadingByTextChannelKey: omitRecordKeys(
      state.isLoadingByTextChannelKey,
      textChannelKeys
    ),
    errorByTextChannelKey: omitRecordKeys(
      state.errorByTextChannelKey,
      textChannelKeys
    ),
    windowByTextChannelKey: omitRecordKeys(
      state.windowByTextChannelKey,
      textChannelKeys
    ),
    jumpByTextChannelKey: omitRecordKeys(
      state.jumpByTextChannelKey,
      textChannelKeys
    ),
  }));
  appAtomRegistry.update(messageComposerAtom, (byKey) =>
    omitRecordKeys(byKey, textChannelKeys)
  );
  appAtomRegistry.update(messageScrollAtom, (byKey) =>
    omitRecordKeys(byKey, textChannelKeys)
  );
}

export function resetMessages(): void {
  cancelChannelNavigationPrefetch();
  pendingLatest.clear();
  pendingOlder.clear();
  pendingNewer.clear();
  for (const { timer } of unloads.values()) {
    if (timer !== null) clearTimeout(timer);
  }
  unloads.clear();
  behind.clear();
  setState(messagesAtom, initialState);
}

bindStoreToActiveAccount(resetMessages);

bindStoreToSocket(() => {
  const { messagesByTextChannelKey, windowByTextChannelKey } =
    getState(messagesAtom);
  for (const [textChannelKey, window] of Rec.toEntries(
    windowByTextChannelKey
  )) {
    if (window.after !== null || behind.has(textChannelKey)) continue;
    const newest = messagesByTextChannelKey[textChannelKey]?.at(-1)?.id;
    if (newest === undefined) {
      // Empty, so it loads as if for the first time
      setState(messagesAtom, (state) => ({
        windowByTextChannelKey: omitRecordKeys(state.windowByTextChannelKey, [
          textChannelKey,
        ]),
      }));
    } else {
      behind.set(textChannelKey, newest);
    }
  }
});
