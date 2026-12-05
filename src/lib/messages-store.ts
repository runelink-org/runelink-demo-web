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
  TextChannelId,
  TextChannelRef,
} from "@runelink/sdk";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Option from "effect/Option";
import {
  appAtomRegistry,
  getState,
  setState,
  stateAtom,
} from "@/lib/atom-registry";
import { messageComposerAtom } from "@/lib/message-composer-store";
import { messageScrollAtom } from "@/lib/message-scroll-store";
import { omitRecordKeys } from "@/lib/record";
import { requestFailureMessage } from "@/lib/request-failure";
import { request } from "@/lib/runelink-session";
import type { RequestFailure, RunelinkSession } from "@/lib/runelink-session";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";
import { forgetChannelTyping } from "@/lib/typing-store";
import { cacheMessageAuthors } from "@/lib/users-store";

// Pages of a text channel's history, from once its latest messages load
export type OlderMessages = {
  // The oldest message loaded, which the next page starts before, or null once
  // there are no older messages
  before: MessageId | null;
  // Pages loaded, including the latest messages
  pageCount: number;
  error: string | null;
};

type MessagesState = {
  messagesByTextChannelKey: Record<
    ResourceKey<TextChannelId>,
    readonly Message[]
  >;
  isLoadingByTextChannelKey: Record<ResourceKey<TextChannelId>, boolean>;
  errorByTextChannelKey: Record<ResourceKey<TextChannelId>, string | null>;
  olderByTextChannelKey: Record<ResourceKey<TextChannelId>, OlderMessages>;
};

const initialState: MessagesState = {
  messagesByTextChannelKey: {},
  isLoadingByTextChannelKey: {},
  errorByTextChannelKey: {},
  olderByTextChannelKey: {},
};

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
 * The messages to show from those loaded from a text channel. Ones received
 * live from before the pages loaded so far, such as edits of older messages,
 * wait for their page, and none show until the latest page loads.
 */
export function pagedMessages(
  messages: readonly Message[],
  older: OlderMessages | undefined
): readonly Message[] {
  if (older === undefined) return [];
  if (older.before === null) return messages;
  const oldest = messages.findIndex((message) => message.id === older.before);
  return oldest > 0 ? messages.slice(oldest) : messages;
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

function updateOlder(
  textChannelKey: ResourceKey<TextChannelId>,
  update: (older: OlderMessages) => OlderMessages
): void {
  setState(messagesAtom, (state) => {
    const older = state.olderByTextChannelKey[textChannelKey];
    if (older === undefined) return {};
    const updated = update(older);
    return updated === older
      ? {}
      : {
          olderByTextChannelKey: {
            ...state.olderByTextChannelKey,
            [textChannelKey]: updated,
          },
        };
  });
}

// A page that is empty or doesn't go further back than `before` has nothing
// older to page from, even if it says there's more.
function oldestToPageFrom(
  page: MessagePage,
  before: MessageId | null = null
): MessageId | null {
  const oldest = page.messages.at(-1)?.id;
  return page.has_more && oldest !== undefined && oldest !== before
    ? oldest
    : null;
}

// Loads a text channel's latest messages once.
export function fetchLatestMessages(
  textChannelRef: TextChannelRef
): Effect.Effect<void, RequestFailure, RunelinkSession> {
  const textChannelKey = resourceKey(textChannelRef);
  return Effect.suspend(() => {
    if (textChannelKey in getState(messagesAtom).olderByTextChannelKey) {
      return Effect.void;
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
          olderByTextChannelKey: {
            ...currentState.olderByTextChannelKey,
            [textChannelKey]: {
              before: oldestToPageFrom(page),
              pageCount: 1,
              error: null,
            },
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

// Loads the page of messages before the oldest loaded from a text channel's
// history, once its latest messages are loaded.
export function fetchOlderMessages(
  textChannelRef: TextChannelRef
): Effect.Effect<void, RequestFailure, RunelinkSession> {
  const textChannelKey = resourceKey(textChannelRef);
  return Effect.suspend(() => {
    const older = getState(messagesAtom).olderByTextChannelKey[textChannelKey];
    const before = older?.before;
    if (before == null) return Effect.void;
    const load = Effect.fn("Messages.fetchOlder")(
      function* (_isCurrent: () => boolean, finish: () => boolean) {
        updateOlder(textChannelKey, (current) =>
          current.error === null ? current : { ...current, error: null }
        );
        const page = (yield* request({
          type: "messages_get_by_text_channel",
          data: { text_channel_ref: textChannelRef, before },
        })).data;
        if (!finish()) return;
        storeMessages(textChannelKey, page.messages);
        updateOlder(textChannelKey, (current) => ({
          before: oldestToPageFrom(page, before),
          pageCount: current.pageCount + 1,
          error: null,
        }));
      },
      (effect, _isCurrent, finish) =>
        effect.pipe(
          Effect.onError((cause) =>
            Effect.sync(() => {
              if (!finish()) return;
              updateOlder(textChannelKey, (current) => ({
                ...current,
                error: failureMessage(cause, "Failed to load older messages"),
              }));
            })
          )
        )
    );
    return shareLoad(pendingOlder, textChannelKey, load);
  });
}

// What opening a text channel loads: its latest messages and the page before
// them, so that scrolling up starts with messages ready. Hovering a channel
// loads the same ahead of opening it. Opening again, such as after
// reconnecting, retries an older page that failed.
export const loadOpenedMessages = Effect.fn("Messages.loadOpened")(function* (
  textChannelRef: TextChannelRef
) {
  yield* fetchLatestMessages(textChannelRef);
  const older =
    getState(messagesAtom).olderByTextChannelKey[resourceKey(textChannelRef)];
  if (older !== undefined && (older.pageCount < 2 || older.error !== null)) {
    yield* fetchOlderMessages(textChannelRef);
  }
});

export const createMessage = Effect.fn("Messages.create")(function* (
  textChannelRef: TextChannelRef,
  newMessage: NewMessage
) {
  const reply = yield* request({
    type: "messages_create",
    data: {
      text_channel_ref: textChannelRef,
      new_message: newMessage,
    },
  });

  storeMessages(resourceKey(textChannelRef), [reply.data]);
  return reply.data;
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

  storeMessages(resourceKey(textChannelRefOf(message)), [reply.data]);
});

/** Removes everything loaded for text channels that are gone. */
export function removeTextChannelState(
  textChannelKeys: readonly ResourceKey<TextChannelId>[]
): void {
  forgetChannelTyping(textChannelKeys);
  // Loads in flight are stale, and loading the channel again starts new ones.
  for (const textChannelKey of textChannelKeys) {
    pendingLatest.delete(textChannelKey);
    pendingOlder.delete(textChannelKey);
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
    olderByTextChannelKey: omitRecordKeys(
      state.olderByTextChannelKey,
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
  setState(messagesAtom, initialState);
}

bindStoreToActiveAccount(resetMessages);
