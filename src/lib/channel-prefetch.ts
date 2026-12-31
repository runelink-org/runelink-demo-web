import { useAtomValue } from "@effect/atom-react";
import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type {
  DmChannel,
  ServerThread,
  TextChannelRef,
  UserRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import type { FocusEvent, PointerEvent } from "react";
import { accountStorageKey, sameUserRef } from "@/lib/account-storage";
import type { AppRoute } from "@/lib/app-route";
import { getState } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import type { HintedChannel } from "@/lib/channel-navigation-hints";
import {
  hintedChannel,
  startChannelNavigationPrefetch,
} from "@/lib/channel-navigation-hints";
import { documentsAtom, fetchDocument } from "@/lib/documents-store";
import {
  fetchLatestMessages,
  loadOpenedMessages,
  messagesAtom,
} from "@/lib/messages-store";
import {
  loadPostList,
  postListsAtom,
  setPostQuery,
} from "@/lib/post-list-store";
import { fetchPostStarter } from "@/lib/post-starters-store";
import type { RequestEffect } from "@/lib/runelink-session";
import { connectionAtom } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";

const PREFETCH_DELAY_MS = 150;

function isConnectedToActiveAccount(): boolean {
  const account = authAtom.pipe(getState, getActiveAccount);
  const connection = getState(connectionAtom);
  return (
    account !== null &&
    connection.status === "connected" &&
    sameUserRef(account, connection.connectedAccount)
  );
}

function runInBackground(load: RequestEffect<void>): void {
  if (!isConnectedToActiveAccount()) return;
  // Opening the row retries a failed background load.
  void runPromise(load.pipe(Effect.ignore));
}

// Loads what a row opens ahead of opening it, so that it opens with its content
// ready. Rows are keyed by what they open.
function useRowPrefetch(
  load: (isHovered: boolean) => RequestEffect<void>,
  // How long the row stays on screen first
  onScreenDelayMs = 0
) {
  // Changes with the account too, which can change without disconnecting
  const connectedAccountKey = useAtomValue(connectionAtom, (connection) =>
    connection.status === "connected" && connection.connectedAccount !== null
      ? accountStorageKey(connection.connectedAccount)
      : null
  );
  const [isOnScreen, setIsOnScreen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const ref = useCallback((element: HTMLElement | null) => {
    if (!element) return undefined;
    const observer = new IntersectionObserver((entries) => {
      setIsOnScreen(entries.at(-1)?.isIntersecting ?? false);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const startOnScreen = useEffectEvent(() => {
    runInBackground(load(false));
  });
  useEffect(() => {
    if (connectedAccountKey === null || !isOnScreen) return undefined;
    const onScreenTimer = setTimeout(startOnScreen, onScreenDelayMs);
    return () => {
      clearTimeout(onScreenTimer);
    };
  }, [connectedAccountKey, isOnScreen, onScreenDelayMs]);

  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Cancel a hover's prefetch for the previous account.
  useEffect(() => cancel, [cancel, connectedAccountKey]);

  function prefetch() {
    cancel();
    runInBackground(load(true));
  }

  // Props for the row's link
  return {
    ref,
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse") return;
      cancel();
      timer.current = setTimeout(prefetch, PREFETCH_DELAY_MS);
    },
    onPointerLeave: cancel,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(":focus-visible")) prefetch();
    },
    onBlur: cancel,
  };
}

// Hovering loads the same as opening does, while a row on screen only loads
// the latest messages.
function loadMessages(textChannelRef: TextChannelRef, isHovered: boolean) {
  return isHovered
    ? loadOpenedMessages(textChannelRef)
    : fetchLatestMessages(textChannelRef);
}

// Opening a forum or document brings what is loaded of it up to date
function loadChannel(
  channel: HintedChannel,
  isHovered: boolean
): RequestEffect<void> {
  const channelRef = { host: channel.host, id: channel.id };
  const key = resourceKey(channelRef);
  switch (channel.kind) {
    case "text": {
      return loadMessages(textChannelRefOf(channel), isHovered);
    }
    case "forum": {
      return getState(postListsAtom)[key]?.isLoaded
        ? Effect.void
        : loadPostList(channel, false);
    }
    case "document": {
      return key in getState(documentsAtom)
        ? Effect.void
        : fetchDocument(channelRef);
    }
  }
}

/** Prefetches a DM channel's messages, returning props for its row's link. */
export function useMessagePrefetch(dmChannel: DmChannel) {
  return useRowPrefetch((isHovered) =>
    loadMessages(textChannelRefOf(dmChannel), isHovered)
  );
}

/** Prefetches a post's messages, returning props for its card's link. */
export function usePostPrefetch(thread: ServerThread) {
  const { host, starter_message_id: starterId } = thread;
  return useRowPrefetch((isHovered) => {
    const load = loadMessages(textChannelRefOf(thread), isHovered);
    if (!isHovered || starterId === null) return load;
    const loadStarter = fetchPostStarter({ host, id: starterId });
    // The replies go on loading if the starter fails to
    return Effect.all([load, Effect.ignore(loadStarter)], {
      concurrency: "unbounded",
      discard: true,
    });
    // So that posts scrolled past in a long forum don't load
  }, PREFETCH_DELAY_MS);
}

/**
 * Prefetches a server channel's latest messages, first posts, or document,
 * returning props for its row's link.
 */
export function useChannelPrefetch(channel: HintedChannel) {
  return useRowPrefetch((isHovered) => loadChannel(channel, isHovered));
}

/**
 * Loads what a new tab opens on before its server loads, going by an earlier
 * visit. Messages wait for the server to confirm their text channel, unlike
 * posts and documents, which are stored by the channel in the route.
 */
export function prefetchOpeningChannel(account: UserRef, route: AppRoute) {
  const channel = hintedChannel(account, route);
  if (channel?.kind === "text") {
    void runPromise(
      startChannelNavigationPrefetch(
        textChannelRefOf(channel),
        getState(messagesAtom).messagesByTextChannelKey
      )
    );
  } else if (channel) {
    if (
      channel.kind === "forum" &&
      route.screen === "channel" &&
      route.postListQuery !== undefined
    ) {
      setPostQuery(channel, route.postListQuery);
    }
    runInBackground(loadChannel(channel, false));
  }
}
