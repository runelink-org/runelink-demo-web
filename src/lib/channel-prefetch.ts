import { useAtomValue } from "@effect/atom-react";
import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type {
  DmChannel,
  ServerChannel,
  ServerRef,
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
import { dmChannelsAtom, findDmMembership } from "@/lib/dm-channels-store";
import { documentsAtom, openDocument } from "@/lib/documents-store";
import { membershipsAtom } from "@/lib/memberships-store";
import { isOpenTextChannel } from "@/lib/message-sound";
import {
  fetchLatestMessages,
  loadOpenedMessages,
  messagesAtom,
} from "@/lib/messages-store";
import { DEFAULT_POST_LIST_QUERY } from "@/lib/post-list-query";
import {
  isPostQuery,
  loadPostList,
  loadPostPage,
  postListsAtom,
  setPostQuery,
} from "@/lib/post-list-store";
import type { AdjacentPosts, PostList } from "@/lib/post-list-store";
import { fetchPostStarter, postStartersAtom } from "@/lib/post-starters-store";
import type { RequestEffect } from "@/lib/runelink-session";
import { connectionAtom } from "@/lib/runelink-session";
import { sameResource, userRefKey } from "@/lib/runelink-store-utils";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { serversAtom } from "@/lib/servers-store";
import { isThreadOf, threadsAtom } from "@/lib/thread-state";
import { isPost } from "@/lib/threads-store";

const PREFETCH_DELAY_MS = 150;
// A forum's next page loads once fewer posts than this follow the open one, so
// that the posts on it have time to load too
const NEXT_PAGE_DISTANCE = 5;

function isConnectedToActiveAccount(): boolean {
  const account = authAtom.pipe(getState, getActiveAccount);
  const connection = getState(connectionAtom);
  return (
    account !== null &&
    connection.status === "connected" &&
    sameUserRef(account, connection.connectedAccount)
  );
}

function runInBackground(load: RequestEffect<unknown>): void {
  if (!isConnectedToActiveAccount()) return;
  // Opening the row retries a failed background load.
  void runPromise(load.pipe(Effect.ignore));
}

// Changes with the account too, which can change without disconnecting
function useConnectedAccountKey(): string | null {
  return useAtomValue(connectionAtom, (connection) =>
    connection.status === "connected" && connection.connectedAccount !== null
      ? accountStorageKey(connection.connectedAccount)
      : null
  );
}

// Loads what a link opens once it's hovered or focused, returning its props
function useHoverPrefetch(
  load: () => RequestEffect<void>,
  // Cancels a waiting prefetch when it changes
  connectedAccountKey: string | null = null
) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Cancel a hover's prefetch for the previous account.
  useEffect(() => cancel, [cancel, connectedAccountKey]);

  function prefetch() {
    cancel();
    runInBackground(load());
  }

  return {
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

// Loads what a row opens ahead of opening it, so that it opens with its content
// ready. Rows are keyed by what they open.
function useRowPrefetch(
  load: (isHovered: boolean) => RequestEffect<void>,
  // How long the row stays on screen first
  onScreenDelayMs = 0
) {
  const connectedAccountKey = useConnectedAccountKey();
  const [isOnScreen, setIsOnScreen] = useState(false);
  const hoverProps = useHoverPrefetch(() => load(true), connectedAccountKey);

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

  return { ref, ...hoverProps };
}

// Hovering, or opening a post next to it, loads the same as opening does, while
// a row on screen only loads the latest messages.
function loadMessages(
  textChannelRef: TextChannelRef,
  isHovered: boolean
): RequestEffect<void> {
  // Opening it loaded these, and the reader would see a page fail to load
  if (isHovered && isOpenTextChannel(resourceKey(textChannelRef))) {
    return Effect.void;
  }
  return isHovered
    ? loadOpenedMessages(textChannelRef)
    : fetchLatestMessages(textChannelRef);
}

function loadThread(
  thread: ServerThread,
  isHovered: boolean
): RequestEffect<void> {
  const { host, starter_message_id: starterId } = thread;
  const load = loadMessages(textChannelRefOf(thread), isHovered);
  if (!isHovered || starterId === null || !isPost(thread)) return load;
  const starterRef = { host, id: starterId };
  // Opening it brings a loaded one up to date
  if (resourceKey(starterRef) in getState(postStartersAtom)) return load;
  const loadStarter = fetchPostStarter(starterRef);
  // The replies go on loading if the starter fails to
  return Effect.all([load, Effect.ignore(loadStarter)], {
    concurrency: "unbounded",
    discard: true,
  });
}

// Opening a forum or document brings what is loaded of it up to date
function loadChannel(
  // An earlier visit's hint doesn't have its version
  channel: HintedChannel & { updated_at?: string },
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
        : openDocument(channelRef, channel.updated_at);
    }
  }
}

function isInServer(serverRef: ServerRef): boolean {
  const account = authAtom.pipe(getState, getActiveAccount);
  if (account === null) return false;
  const { membershipsByUserRefKey, areMembershipsCurrent } =
    getState(membershipsAtom);
  return (
    areMembershipsCurrent &&
    (membershipsByUserRefKey[userRefKey(account)] ?? []).some(({ server }) =>
      sameResource(server, serverRef)
    )
  );
}

/**
 * Loads what a link opens. Anyone can link to anything, so this only loads what
 * the client knows that the user can open. Asking about anything else could tell
 * a host that the user is reading the link.
 */
export function loadLinkedPage(route: AppRoute): RequestEffect<void> {
  if (route.screen === "dm") {
    const { memberships, areMembershipsStale } = getState(dmChannelsAtom);
    const membership = findDmMembership(memberships, route.dmChannelRef);
    return membership === undefined || areMembershipsStale
      ? Effect.void
      : loadMessages(textChannelRefOf(membership.dm_channel), true);
  }
  if (route.screen !== "channel" && route.screen !== "thread") {
    return Effect.void;
  }
  const { serverRef, channelId } = route;
  const channel = getState(serversAtom).serverWithChannelsByKey[
    resourceKey(serverRef)
  ]?.channels.find(({ id }) => id === channelId);
  // The channels of a server left while disconnected can still be loaded
  if (!isInServer(serverRef) || !channel || channel.kind === "category") {
    return Effect.void;
  }
  if (route.screen === "thread") {
    const key = resourceKey({ host: serverRef.host, id: route.threadId });
    const thread = getState(threadsAtom).threadByKey[key];
    return thread !== undefined && isThreadOf(thread, serverRef, channelId)
      ? loadThread(thread, true)
      : Effect.void;
  }
  // A list keeps its sort and filters until it's opened with others
  return channel.kind === "forum" &&
    !isPostQuery(channel, route.postListQuery ?? DEFAULT_POST_LIST_QUERY)
    ? Effect.void
    : loadChannel(channel, true);
}

/**
 * Prefetches what a link in the app opens once it's hovered or focused,
 * returning props for the link.
 */
export function useLinkPrefetch(route: AppRoute | null) {
  return useHoverPrefetch(() =>
    route === null ? Effect.void : loadLinkedPage(route)
  );
}

/** Prefetches a DM channel's messages, returning props for its row's link. */
export function useMessagePrefetch(dmChannel: DmChannel) {
  return useRowPrefetch((isHovered) =>
    loadMessages(textChannelRefOf(dmChannel), isHovered)
  );
}

/** Prefetches a post's messages, returning props for its card's link. */
export function usePostPrefetch(thread: ServerThread) {
  return useRowPrefetch(
    (isHovered) => loadThread(thread, isHovered),
    // So that posts scrolled past in a long forum don't load
    PREFETCH_DELAY_MS
  );
}

/**
 * Prefetches the two posts before and after an open one in its forum's list,
 * and the list's next page once it's near.
 */
export function useAdjacentPostPrefetch(
  channel: ForumServerChannel,
  list: PostList,
  { previous, next }: AdjacentPosts
): void {
  const connectedAccountKey = useConnectedAccountKey();
  const posts = [...next.slice(0, 2), ...previous.slice(0, 2)];
  const loadPosts = useEffectEvent(() => {
    for (const post of posts) runInBackground(loadThread(post, true));
  });
  const postsKey = posts.map(resourceKey).join(" ");
  useEffect(() => {
    loadPosts();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Loads for other posts or another connection.
  }, [postsKey, connectedAccountKey]);

  // With none before it, the open post may be many pages past those loaded.
  // Those pages, and one that failed, only load on going to the next post.
  const isNextPageNeeded =
    connectedAccountKey !== null &&
    previous.length > 0 &&
    next.length < NEXT_PAGE_DISTANCE &&
    list.next !== null &&
    !list.isLoading &&
    list.error === null;
  useEffect(() => {
    if (isNextPageNeeded) runInBackground(loadPostPage(channel, "next"));
  }, [channel, isNextPageNeeded]);
}

/**
 * Prefetches a server channel's latest messages, first posts, or document,
 * returning props for its row's link.
 */
export function useChannelPrefetch(channel: ServerChannel & HintedChannel) {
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
