import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type { Message, MessageId, TextChannelRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { cancelChannelNavigationPrefetchExceptFor } from "@/lib/channel-navigation-hints";
import {
  cancelJumpToMessage,
  jumpToMessage,
  loadOpenedMessages,
  messagesAtom,
  windowMessages,
} from "@/lib/messages-store";
import { connectionAtom } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { usersAtom, withoutDeletedAuthors } from "@/lib/users-store";

const EMPTY_MESSAGES: readonly Message[] = [];

/** Moves a text channel's window, telling the reader if it fails. */
export function jumpTo(
  textChannelRef: TextChannelRef,
  target: MessageId | null
) {
  void runPromise(
    jumpToMessage(textChannelRef, target).pipe(
      Effect.tap((error) =>
        Effect.sync(() => {
          if (error !== null) toast.error(error);
        })
      )
    )
  );
}

/**
 * Loads the open text channel's messages and moves to the linked one. Each
 * message received renders what uses this again, so keep it out of `App`.
 * `textChannelRef` must be stable.
 */
export function useOpenMessages(
  textChannelRef: TextChannelRef | null,
  targetMessageId: MessageId | null
) {
  const isConnected = useAtomValue(
    connectionAtom,
    (state) => state.status === "connected"
  );
  const deletedUntilByRefKey = useAtomValue(
    usersAtom,
    (state) => state.deletedUntilByRefKey
  );
  const textChannelKey = textChannelRef ? resourceKey(textChannelRef) : null;
  // Background prefetches should not rerender the open conversation.
  const loadedMessages =
    useAtomValue(messagesAtom, (state) =>
      textChannelKey === null
        ? undefined
        : state.messagesByTextChannelKey[textChannelKey]
    ) ?? EMPTY_MESSAGES;
  const messageWindow = useAtomValue(messagesAtom, (state) =>
    textChannelKey === null
      ? undefined
      : state.windowByTextChannelKey[textChannelKey]
  );
  const messageJump = useAtomValue(messagesAtom, (state) =>
    textChannelKey === null
      ? undefined
      : state.jumpByTextChannelKey[textChannelKey]
  );
  const isLoading = useAtomValue(messagesAtom, (state) =>
    textChannelKey === null
      ? false
      : (state.isLoadingByTextChannelKey[textChannelKey] ?? false)
  );
  const error = useAtomValue(messagesAtom, (state) =>
    textChannelKey === null
      ? null
      : (state.errorByTextChannelKey[textChannelKey] ?? null)
  );
  // Messages carry copies of their authors, who may have been deleted since
  const messages = useMemo(
    () =>
      withoutDeletedAuthors(
        deletedUntilByRefKey,
        windowMessages(loadedMessages, messageWindow)
      ),
    [deletedUntilByRefKey, loadedMessages, messageWindow]
  );
  const hasLoaded = messageWindow !== undefined;

  useEffect(() => {
    if (textChannelRef === null || !isConnected) return;
    // A prefetch for a channel the app didn't open on goes unused.
    cancelChannelNavigationPrefetchExceptFor(textChannelRef);

    void runPromise(
      loadOpenedMessages(textChannelRef).pipe(
        // The store shows the error in the message pane.
        Effect.ignore
      )
    );
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Load the channel again once its messages are removed, such as when its server is left and joined again.
  }, [isConnected, hasLoaded, textChannelRef]);

  // A message link opens once: moving to the message if it isn't loaded, or
  // stopping a move elsewhere if it is. Unloading it later or rendering again
  // doesn't move the reader back. Opening another stops moving to this one,
  // even in another channel.
  const openedTargetRef = useRef<{
    textChannelRef: TextChannelRef;
    key: string;
  } | null>(null);
  const closeTarget = useCallback(() => {
    if (openedTargetRef.current === null) return;
    cancelJumpToMessage(openedTargetRef.current.textChannelRef);
    openedTargetRef.current = null;
  }, []);
  const openTarget = useCallback(
    (messageId: MessageId, loaded?: Message) => {
      if (textChannelRef === null) return;
      closeTarget();
      openedTargetRef.current = {
        textChannelRef,
        key: `${resourceKey(textChannelRef)}/${messageId}`,
      };
      if (loaded === undefined) {
        jumpTo(textChannelRef, messageId);
      } else if (loaded.deleted_at !== null) {
        toast.error("The linked message has been deleted.");
      }
    },
    [closeTarget, textChannelRef]
  );

  // A link opened by navigating, such as in a new tab or going back
  const targetMessage =
    targetMessageId === null
      ? undefined
      : messages.find((message) => message.id === targetMessageId);
  useEffect(() => {
    const target =
      targetMessageId === null || textChannelKey === null
        ? null
        : `${textChannelKey}/${targetMessageId}`;
    // Such as going back from the link, or to another one that is still
    // loading
    if (openedTargetRef.current?.key !== target) closeTarget();
    if (
      targetMessageId === null ||
      !isConnected ||
      !hasLoaded ||
      openedTargetRef.current !== null
    ) {
      return;
    }
    openTarget(targetMessageId, targetMessage);
  }, [
    closeTarget,
    hasLoaded,
    isConnected,
    openTarget,
    targetMessage,
    targetMessageId,
    textChannelKey,
  ]);
  // Stops moving to a link once the pane closes, such as for the settings
  useEffect(() => closeTarget, [closeTarget]);

  return {
    messages,
    messageWindow,
    messageJump,
    isLoading,
    error,
    /** Opens a message that isn't shown, moving to it. */
    openTarget,
  };
}
