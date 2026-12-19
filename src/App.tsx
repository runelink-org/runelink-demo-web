import {
  cancelChannelNavigationPrefetch,
  cancelChannelNavigationPrefetchExceptFor,
  rememberChannelNavigationHints,
  startChannelNavigationPrefetch,
} from "@/lib/channel-navigation-hints";
import { ChannelSettingsPage } from "@/components/channel-settings/ChannelSettingsPage";
import { ThreadSettingsPage } from "@/components/threads/ThreadSettingsPage";
import { serverRefOf, resourceKey, threadTitle } from "@runelink/sdk";
import type {
  DmChannel,
  Host,
  Message,
  MessageIdempotencyKey,
  MessageId,
  NewDmChannel,
  ResourceKey,
  Server,
  ServerChannel,
  ServerChannelId,
  ServerChannelKind,
  ServerChannelMove,
  ServerId,
  ServerRef,
  ServerThread,
  ServerWithChannels,
  TextChannelRef,
  UserRef,
} from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { toast } from "sonner";
import { AuthScreen } from "@/components/AuthScreen";
import { DmMemberList } from "@/components/dms/DmMemberList";
import { DmSidebarPanel } from "@/components/dms/DmSidebarPanel";
import { useDmMembers } from "@/components/dms/use-dm-members";
import { MembersPage } from "@/components/members/MembersPage";
import { ServerMemberList } from "@/components/members/ServerMemberList";
import { MessagesPane } from "@/components/MessagesPane";
import { ServerSettingsPage } from "@/components/server-settings/ServerSettingsPage";
import { Sidebar } from "@/components/Sidebar";
import { getState } from "@/lib/atom-registry";
import {
  authAtom,
  getActiveAccount,
  getActiveAccountAuth,
  setAuthError,
} from "@/lib/auth-store";
import {
  getAppRoutePath,
  getContentRoute,
  isDmRoute,
  threadBackRoute,
} from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import {
  createChannel,
  deleteChannel,
  moveChannel,
} from "@/lib/channels-store";
import {
  conversationRoute,
  conversationTextChannelRef,
  threadRoute,
} from "@/lib/conversation";
import type { Conversation } from "@/lib/conversation";
import {
  dmChannelsAtom,
  findDmMembership,
  loadDmMemberships,
  openDmChannel as openDmChannelEffect,
} from "@/lib/dm-channels-store";
import { dmChannelDisplay, dmGroupTitle } from "@/lib/dm-display";
import { navigationAtom } from "@/lib/navigation-store";
import {
  loadReadPositions,
  readPositionsAtom,
  refreshStaleReadPositions,
} from "@/lib/read-positions-store";
import { OpenDmContext } from "@/lib/open-dm-context";
import { toastFailure } from "@/lib/toast-failure";
import {
  requestFailureMessage,
  UNKNOWN_USER_MESSAGE,
} from "@/lib/request-failure";
import {
  cancelPendingAuthentication as cancelPendingAuthenticationEffect,
  connectionAtom,
  NotConnectedError,
  SessionChangedError,
} from "@/lib/runelink-session";
import type { RequestEffect } from "@/lib/runelink-session";
import {
  deleteMembership,
  fetchMembersByServer,
  fetchMembershipsByUser,
  membershipsAtom,
  upsertMembership,
} from "@/lib/memberships-store";
import {
  createMessage,
  deleteMessage,
  cancelJumpToMessage,
  fetchNewerMessages,
  fetchOlderMessages,
  jumpToMessage,
  loadOpenedMessages,
  messagesAtom,
  windowMessages,
} from "@/lib/messages-store";
import { debugRunelink, reportRunelinkFailure } from "@/lib/runelink-debug";
import {
  isParentChannel,
  sameResource,
  userRefKey,
} from "@/lib/runelink-store-utils";
import type { ParentServerChannel } from "@/lib/runelink-store-utils";
import { NewPostPage } from "@/components/forums/NewPostPage";
import { ForumPane } from "@/components/forums/ForumPane";
import { useReadPost } from "@/lib/use-read-post";
import { runFork, runPromise, startApp } from "@/lib/runtime";
import { startTypingSender } from "@/lib/typing-sender";
import {
  createServer,
  fetchServers,
  fetchServerWithChannels,
  serversAtom,
} from "@/lib/servers-store";
import { removeChannelState } from "@/lib/runelink-updates";
import { useAppNavigation } from "@/lib/use-app-navigation";
import { useOpenThread } from "@/lib/use-open-thread";
import { isThreadOf } from "@/lib/thread-state";
import { createThread, loadServerThreads } from "@/lib/threads-store";
import { sameUserRef } from "@/lib/account-storage";
import { useIsWideLayout } from "@/lib/use-wide-layout";
import {
  fetchUserByRef,
  usersAtom,
  userName,
  withoutDeletedAuthors,
} from "@/lib/users-store";

const EMPTY_MESSAGES: readonly Message[] = [];

function cancelPendingAuthentication() {
  runFork(cancelPendingAuthenticationEffect);
}

function getTargetHost(serverHost: Host, activeHost: Host): Host | null {
  return serverHost === activeHost ? null : serverHost;
}

// The servers being loaded, which the effect that loads missing ones skips
const pendingServerDetails = new Set<ResourceKey<ServerId>>();

// Loads a server's channels and threads. A failure, such as on an unreachable
// peer host, is recorded for the channel list rather than returned.
function loadServerDetails(
  serverRef: ServerRef,
  setServerErrorByKey: Dispatch<
    SetStateAction<Record<ResourceKey<ServerId>, string>>
  >
) {
  const key = resourceKey(serverRef);
  return Effect.sync(() => pendingServerDetails.add(key)).pipe(
    Effect.andThen(fetchServerWithChannels(serverRef)),
    Effect.andThen(() =>
      loadServerThreads(serverRef).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Failed to load threads", error)
        )
      )
    ),
    Effect.catch((error) =>
      Effect.logWarning("Failed to load server", error).pipe(
        Effect.andThen(
          Effect.sync(() => {
            setServerErrorByKey((errors) => ({
              ...errors,
              [key]: `Couldn't load channels from ${serverRef.host}. ${requestFailureMessage(error)}`,
            }));
          })
        )
      )
    ),
    Effect.ensuring(Effect.sync(() => pendingServerDetails.delete(key))),
    Effect.asVoid
  );
}

function handleMoveChannel(
  channel: ServerChannel,
  channelMove: ServerChannelMove
): RequestEffect<void> {
  return moveChannel(channel, channelMove).pipe(Effect.asVoid);
}

// Capture trace definitions once, while handlers still close over the current render.
const withCreateChannelSpan = Effect.fn("App.createChannel");
const withDeleteChannelSpan = Effect.fn("App.deleteChannel");
const withCreateServerSpan = Effect.fn("App.createServer");
const withJoinServerSpan = Effect.fn("App.joinServer");

// Moves a text channel's window, telling the reader if it fails
function jumpTo(textChannelRef: TextChannelRef, target: MessageId | null) {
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

export function App() {
  const pendingMembersServerKeysRef = useRef<Set<ResourceKey<ServerId>>>(
    new Set()
  );
  const { route, navigate, getCurrentRoute, backOrReplace, reconcileServers } =
    useAppNavigation();
  const previousRouteRef = useRef(route);
  const authReturnRouteRef = useRef<AppRoute | null>(
    route.screen === "auth" ? null : route
  );
  const [manageSessionId, setManageSessionId] = useState(0);
  const [shouldPrefillAccount, setShouldPrefillAccount] = useState(true);
  const [manageOriginAccountKey, setManageOriginAccountKey] = useState<
    string | null
  >(null);
  const [membersErrorByServerKey, setMembersErrorByServerKey] = useState<
    Record<ResourceKey<ServerId>, string>
  >({});
  const [isSidebarLoading, setIsSidebarLoading] = useState(false);
  const [resolvedSidebarAccountKey, setResolvedSidebarAccountKey] = useState<
    string | null
  >(null);
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const [serverErrorByKey, setServerErrorByKey] = useState<
    Record<ResourceKey<ServerId>, string>
  >({});

  const isWideLayout = useIsWideLayout();
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  // Only whether the active account is signed in matters here, not its
  // tokens, which refreshes in any tab replace.
  const isSignedIn = useAtomValue(
    authAtom,
    (state) => getActiveAccountAuth(state) !== null
  );
  const selectedServerRef = useAtomValue(
    navigationAtom,
    (state) => state.selectedServerRef
  );
  const isDmView = isDmRoute(route);
  // Servers aren't selected while DMs are
  const selectedServerKey =
    isDmView || selectedServerRef == null
      ? null
      : resourceKey(selectedServerRef);
  const selectedChannelIdByServerKey = useAtomValue(
    navigationAtom,
    (state) => state.selectedChannelIdByServerKey
  );
  const selectedDmChannelRef = useAtomValue(
    navigationAtom,
    (state) => state.selectedDmChannelRef
  );
  const connectionStatus = useAtomValue(
    connectionAtom,
    (state) => state.status
  );
  const connectedAccount = useAtomValue(
    connectionAtom,
    (state) => state.connectedAccount
  );
  const connectionError = useAtomValue(
    connectionAtom,
    (state) => state.lastError
  );
  const membershipsByUserRefKey = useAtomValue(
    membershipsAtom,
    (state) => state.membershipsByUserRefKey
  );
  const membersByServerKey = useAtomValue(
    membershipsAtom,
    (state) => state.membersByServerKey
  );
  const hasFetchedMembersByServerKey = useAtomValue(
    membershipsAtom,
    (state) => state.hasFetchedMembersByServerKey
  );
  const isLoadingMembersByServerKey = useAtomValue(
    membershipsAtom,
    (state) => state.isLoadingByServerKey
  );
  const serverWithChannelsByKey = useAtomValue(
    serversAtom,
    (state) => state.serverWithChannelsByKey
  );
  const { userByRefKey, deletedUntilByRefKey } = useAtomValue(usersAtom);
  const dmMemberships = useAtomValue(
    dmChannelsAtom,
    (state) => state.memberships
  );
  const areDmMembershipsStale = useAtomValue(
    dmChannelsAtom,
    (state) => state.areMembershipsStale
  );
  const dmMembershipsError = useAtomValue(
    dmChannelsAtom,
    (state) => state.membershipsError
  );
  // The DMs reopen on the DM that was open last, once the current DMs show the
  // account is still in it
  const dmsRoute: AppRoute =
    selectedDmChannelRef !== null &&
    !areDmMembershipsStale &&
    findDmMembership(dmMemberships, selectedDmChannelRef) !== undefined
      ? { screen: "dm", dmChannelRef: selectedDmChannelRef }
      : { screen: "dms" };
  // Without DMs, an unreachable host keeps them from loading
  const dmsError =
    dmMembershipsError ??
    (dmMemberships === null && connectionStatus !== "connected"
      ? connectionError
      : null);

  const activeAccountKey = activeAccount
    ? `${activeAccount.name}@${activeAccount.host}`
    : null;
  const serverSettingsServerKey =
    route.screen === "server-settings" ? resourceKey(route.serverRef) : null;

  useEffect(() => {
    if (previousRouteRef.current.screen === "auth" && route.screen !== "auth") {
      cancelPendingAuthentication();
    }
    previousRouteRef.current = route;
  }, [route]);

  const [membersLoadContext, setMembersLoadContext] = useState({
    route,
    connectionStatus,
    activeAccountKey,
  });
  // Retry failed member loads after navigation, reconnects, or account changes.
  if (
    membersLoadContext.route !== route ||
    membersLoadContext.connectionStatus !== connectionStatus ||
    membersLoadContext.activeAccountKey !== activeAccountKey
  ) {
    setMembersLoadContext({ route, connectionStatus, activeAccountKey });
    setMembersErrorByServerKey({});
  }

  if (route.screen !== "auth" && manageOriginAccountKey !== null) {
    setManageOriginAccountKey(null);
    setShouldPrefillAccount(true);
  }

  useEffect(() => {
    if ((!activeAccount || !isSignedIn) && route.screen !== "auth") {
      authReturnRouteRef.current = route;
      navigate({ screen: "auth" }, "replace");
    }
  }, [activeAccount, isSignedIn, navigate, route]);

  useEffect(() => {
    startTypingSender();
    startApp((message) => {
      toast(message);
    });
  }, []);

  if (
    (!activeAccount || !isSignedIn) &&
    (isSidebarLoading ||
      resolvedSidebarAccountKey !== null ||
      sidebarError !== null)
  ) {
    setIsSidebarLoading(false);
    setResolvedSidebarAccountKey(null);
    setSidebarError(null);
  }

  useEffect(() => {
    if (!activeAccount || !isSignedIn || connectionStatus !== "connected") {
      return undefined;
    }

    const account = activeAccount;
    const currentRoute = getCurrentRoute();
    const prefetch = runFork(
      startChannelNavigationPrefetch(
        account,
        currentRoute.screen === "auth"
          ? (authReturnRouteRef.current ?? currentRoute)
          : currentRoute,
        getState(messagesAtom).messagesByTextChannelKey
      )
    );
    const accountKey = `${account.name}@${account.host}`;
    let isCancelled = false;

    const loadSidebar = Effect.gen(function* () {
      const memberships = yield* fetchMembershipsByUser(account);
      // The account may have changed while the memberships loaded.
      if (isCancelled) return;
      debugRunelink("sidebar memberships loaded", {
        user: account,
        servers: memberships.map((membership) =>
          resourceKey(membership.server)
        ),
      });
      // A server that fails to load, such as on an unreachable peer host, is
      // shown from its membership until it loads, so it doesn't keep the
      // others from being used. The servers are reconciled with the route
      // from the memberships once the load finishes.
      yield* Effect.forEach(
        memberships,
        (membership) =>
          loadServerDetails(membership.server, setServerErrorByKey),
        { concurrency: "unbounded", discard: true }
      );
    });

    function startSidebarLoad() {
      setIsSidebarLoading(true);
      setResolvedSidebarAccountKey(null);
      setSidebarError(null);
      setServerErrorByKey({});
      void runPromise(
        loadSidebar.pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              if (!isCancelled) {
                reportRunelinkFailure("warn", "Failed to load servers", error);
                setSidebarError(requestFailureMessage(error));
                reconcileServers([]);
              }
            })
          ),
          Effect.ensuring(
            Effect.sync(() => {
              if (isCancelled) return;
              setIsSidebarLoading(false);
              setResolvedSidebarAccountKey(accountKey);
            })
          )
        )
      );
    }

    startSidebarLoad();

    return () => {
      isCancelled = true;
      prefetch.interruptUnsafe();
      cancelChannelNavigationPrefetch();
    };
  }, [
    activeAccount,
    isSignedIn,
    connectionStatus,
    getCurrentRoute,
    reconcileServers,
  ]);

  useEffect(() => {
    if (activeAccount && isSignedIn && connectionStatus === "connected") {
      rememberChannelNavigationHints(activeAccount, serverWithChannelsByKey);
    }
  }, [activeAccount, isSignedIn, connectionStatus, serverWithChannelsByKey]);

  // Lists the account's DMs when they need it, such as when they first load,
  // after reconnecting, or once an update shows a DM they miss, on any route
  // so that DM links and messaging members find them. A listing that may
  // predate a change is listed again, and a failure is shown in the DMs until
  // it is retried.
  useEffect(() => {
    if (
      activeAccount &&
      isSignedIn &&
      connectionStatus === "connected" &&
      areDmMembershipsStale &&
      dmMembershipsError === null
    ) {
      void runPromise(
        loadDmMemberships.pipe(
          Effect.repeat({
            while: () => getState(dmChannelsAtom).areMembershipsStale,
          }),
          Effect.ignore
        )
      );
    }
  }, [
    activeAccount,
    isSignedIn,
    connectionStatus,
    areDmMembershipsStale,
    dmMembershipsError,
  ]);

  // Each socket loads the read positions again, since updates can be missed
  // while disconnected.
  useEffect(() => {
    if (activeAccount && isSignedIn && connectionStatus === "connected") {
      void runPromise(loadReadPositions());
    }
  }, [activeAccount, isSignedIn, connectionStatus]);

  // Each change to the stale summaries fetches them, once all have loaded
  const staleReadPositions = useAtomValue(readPositionsAtom, (state) =>
    state.isLoaded ? state.staleByTextChannelKey : null
  );
  useEffect(() => {
    if (
      staleReadPositions !== null &&
      Object.keys(staleReadPositions).length > 0 &&
      connectionStatus === "connected"
    ) {
      void runPromise(refreshStaleReadPositions());
    }
  }, [staleReadPositions, connectionStatus]);

  const activeMemberships = activeAccount
    ? membershipsByUserRefKey[userRefKey(activeAccount)]
    : undefined;

  const hydratedServers = useMemo(
    () =>
      (activeMemberships ?? []).map(
        (membership) =>
          serverWithChannelsByKey[resourceKey(membership.server)] ?? {
            server: membership.server,
            channels: [],
          }
      ),
    [activeMemberships, serverWithChannelsByKey]
  );

  const hydratedServerByKey: Record<
    ResourceKey<ServerId>,
    ServerWithChannels
  > = useMemo(() => {
    const byKey: Record<ResourceKey<ServerId>, ServerWithChannels> = {};
    for (const serverWithChannels of hydratedServers) {
      byKey[resourceKey(serverWithChannels.server)] = serverWithChannels;
    }
    return byKey;
  }, [hydratedServers]);

  const missingMembershipServers = useMemo(() => {
    if (!activeAccount || !activeMemberships) {
      return [];
    }

    return activeMemberships.filter(
      (membership) =>
        !(resourceKey(membership.server) in serverWithChannelsByKey)
    );
  }, [activeAccount, activeMemberships, serverWithChannelsByKey]);

  useEffect(() => {
    if (!activeAccount || connectionStatus !== "connected") {
      pendingServerDetails.clear();
      return;
    }

    // A server that failed to load is tried again when it's opened
    const membershipsToFetch = missingMembershipServers.filter((membership) => {
      const key = resourceKey(membership.server);
      return (
        !pendingServerDetails.has(key) &&
        (key === selectedServerKey || !(key in serverErrorByKey))
      );
    });

    if (membershipsToFetch.length === 0) {
      return;
    }

    for (const membership of membershipsToFetch) {
      void runPromise(
        loadServerDetails(membership.server, setServerErrorByKey)
      );
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies -- A failure must not try the open server again right away.
  }, [
    activeAccount,
    connectionStatus,
    missingMembershipServers,
    selectedServerKey,
  ]);

  // Only whether it's loaded, since message authors fill the cache often
  const hasActiveUser =
    activeAccount !== null && userRefKey(activeAccount) in userByRefKey;
  useEffect(() => {
    if (!activeAccount || connectionStatus !== "connected" || hasActiveUser) {
      return;
    }
    void runPromise(
      fetchUserByRef(activeAccount).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Failed to load the active user", error)
        )
      )
    );
  }, [activeAccount, connectionStatus, hasActiveUser]);

  useEffect(() => {
    if (
      isSidebarLoading ||
      activeAccountKey == null ||
      activeAccountKey === "" ||
      resolvedSidebarAccountKey !== activeAccountKey
    ) {
      return;
    }

    debugRunelink("hydrate sidebar servers", {
      selectedServerKey,
      hydratedServers: hydratedServers.map((server) =>
        resourceKey(server.server)
      ),
    });

    reconcileServers(hydratedServers);
  }, [
    activeAccountKey,
    hydratedServers,
    isSidebarLoading,
    reconcileServers,
    resolvedSidebarAccountKey,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Reconcile the route when the stored channel selection changes.
    selectedChannelIdByServerKey,
    selectedServerKey,
  ]);

  const selectedChannelId =
    selectedServerKey == null
      ? null
      : (selectedChannelIdByServerKey[selectedServerKey] ?? null);

  const selectedServer =
    selectedServerKey == null
      ? null
      : (hydratedServerByKey[selectedServerKey] ?? null);
  const activeUser = activeAccount
    ? (userByRefKey[userRefKey(activeAccount)] ?? null)
    : null;
  function canManageServer(server: Server): boolean {
    return (
      activeUser?.role === "admin" ||
      activeMemberships?.some(
        (membership) =>
          sameResource(membership.server, server) && membership.role === "admin"
      ) === true
    );
  }
  const canDeleteSelectedServer = selectedServer
    ? canManageServer(selectedServer.server)
    : false;
  const canModerateSelectedMessages = canDeleteSelectedServer;
  // The servers stay loading until their load for the active account
  // finishes, which can't start while the host is unreachable
  const hasLoadedServers = resolvedSidebarAccountKey === activeAccountKey;
  function getServersError() {
    if (hasLoadedServers) return sidebarError;
    if (connectionStatus === "connected") return null;
    return connectionError;
  }

  const serversError = getServersError();
  const isServersLoading =
    !hasLoadedServers && (serversError == null || serversError === "");
  const hydratingServerKey =
    selectedServer != null &&
    selectedServerKey != null &&
    !(selectedServerKey in serverWithChannelsByKey)
      ? selectedServerKey
      : null;
  const isSelectedServerHydrating = hydratingServerKey != null;
  const selectedServerError =
    hydratingServerKey == null
      ? null
      : (serverErrorByKey[hydratingServerKey] ?? null);
  // Categories can't be opened, so only text channels and forums count as
  // selected
  const selectedParentChannel = selectedServer?.channels.find(
    (channel): channel is ParentServerChannel =>
      channel.id === selectedChannelId && isParentChannel(channel)
  );
  const selectedChannel =
    selectedParentChannel?.kind === "text" ? selectedParentChannel : undefined;
  const selectedForum =
    selectedParentChannel?.kind === "forum" ? selectedParentChannel : undefined;
  const threadRouteOpen =
    route.screen === "thread" || route.screen === "thread-settings"
      ? route
      : null;
  const openThread = useOpenThread(
    threadRouteOpen && {
      host: threadRouteOpen.serverRef.host,
      id: threadRouteOpen.threadId,
    },
    connectionStatus === "connected",
    selectedForum === undefined ? "thread" : "post",
    () => {
      const current = getCurrentRoute();
      if (current.screen === "thread" || current.screen === "thread-settings") {
        navigate(
          getContentRoute(current.serverRef, current.channelId),
          "replace"
        );
      }
    }
  );
  // Once it is known to be beneath the route's channel
  const selectedThread =
    openThread !== undefined &&
    threadRouteOpen !== null &&
    isThreadOf(openThread, threadRouteOpen.serverRef, threadRouteOpen.channelId)
      ? openThread
      : undefined;
  const canManageSelectedThread =
    selectedThread !== undefined &&
    (canDeleteSelectedServer ||
      sameUserRef(activeAccount, selectedThread.creator));
  // Posts' creators can delete them, but only admins other threads
  const canDeleteSelectedThread =
    selectedForum === undefined
      ? canDeleteSelectedServer
      : canManageSelectedThread;
  // A link to a thread under another channel, such as one with a mistyped
  // path, goes to the thread's own
  useEffect(() => {
    if (
      openThread === undefined ||
      threadRouteOpen === null ||
      selectedThread !== undefined
    ) {
      return;
    }
    navigate(
      {
        ...threadRouteOpen,
        serverRef: serverRefOf(openThread),
        channelId: openThread.parent_channel_id,
      },
      "replace"
    );
  }, [navigate, openThread, selectedThread, threadRouteOpen]);
  const openDmChannelRef =
    route.screen === "dm" || route.screen === "dm-members"
      ? route.dmChannelRef
      : null;
  const openDmMembership =
    openDmChannelRef === null
      ? undefined
      : findDmMembership(dmMemberships, openDmChannelRef);
  const openDmChannel = openDmMembership?.dm_channel ?? null;
  const openDmMembers = useDmMembers(openDmChannel);
  // Apart from the rest, so only DM channels follow the users cache
  const dmConversation: Conversation | null = useMemo(
    () =>
      openDmChannel && {
        kind: "dm",
        dmChannel: openDmChannel,
        ...dmChannelDisplay(
          openDmChannel,
          activeAccount,
          userByRefKey,
          openDmMembers.members
        ),
      },
    [activeAccount, openDmChannel, openDmMembers.members, userByRefKey]
  );
  // One-to-one DM channels show no members pane, as they name their users
  const hasMembers = openDmChannel?.kind !== "one_to_one";
  const isOpenDmAdmin =
    openDmChannel?.kind === "group" && openDmMembership?.role === "admin";
  const isThreadOpen = route.screen === "thread";
  const conversation: Conversation | null = useMemo(() => {
    if (isDmView) return dmConversation;
    if (isThreadOpen) {
      return selectedThread && selectedParentChannel
        ? {
            kind: "thread",
            thread: selectedThread,
            channel: selectedParentChannel,
          }
        : null;
    }
    return selectedChannel
      ? { kind: "channel", channel: selectedChannel }
      : null;
  }, [
    dmConversation,
    isDmView,
    isThreadOpen,
    selectedChannel,
    selectedParentChannel,
    selectedThread,
  ]);
  useReadPost(
    // Only once the channel is the thread's parent, which for one render
    // after opening another thread can still be the channel shown before it
    conversation?.kind === "thread" &&
      conversation.channel.kind === "forum" &&
      isThreadOf(
        conversation.thread,
        serverRefOf(conversation.channel),
        conversation.channel.id
      )
      ? { thread: conversation.thread, channel: conversation.channel }
      : null,
    activeAccount
  );
  // A forum's list, creating a post in it, or its members, instead of
  // messages
  const forumScreen =
    selectedForum !== undefined &&
    (route.screen === "channel" ||
      route.screen === "new-post" ||
      route.screen === "channel-members")
      ? route.screen
      : null;
  const serverSettingsServer =
    serverSettingsServerKey == null
      ? null
      : (hydratedServerByKey[serverSettingsServerKey] ?? null);
  const serverSettingsMembers =
    serverSettingsServerKey == null
      ? []
      : (membersByServerKey[serverSettingsServerKey] ?? []);
  const isServerSettingsOpen = serverSettingsServerKey != null;
  const isChannelSettingsOpen =
    route.screen === "channel-settings" || route.screen === "thread-settings";
  const channelSettingsServer =
    route.screen === "channel-settings"
      ? (hydratedServerByKey[resourceKey(route.serverRef)] ?? null)
      : null;
  const channelSettingsChannel =
    route.screen === "channel-settings"
      ? (channelSettingsServer?.channels.find(
          (channel) => channel.id === route.channelId
        ) ?? null)
      : null;
  const isChannelSettingsServerHydrating =
    channelSettingsServer !== null &&
    !(resourceKey(channelSettingsServer.server) in serverWithChannelsByKey);
  const channelSettingsError =
    serversError ??
    (isChannelSettingsServerHydrating
      ? (serverErrorByKey[resourceKey(channelSettingsServer.server)] ?? null)
      : null);
  const isLoadingServerSettingsMembers =
    serverSettingsServerKey == null
      ? false
      : (isLoadingMembersByServerKey[serverSettingsServerKey] ?? false);
  function getServerSettingsMembersError() {
    if (
      isServerSettingsOpen &&
      !isLoadingServerSettingsMembers &&
      !serverSettingsServer
    ) {
      return "Failed to load the selected server.";
    }
    if (serverSettingsServerKey != null) {
      return membersErrorByServerKey[serverSettingsServerKey] ?? null;
    }
    return null;
  }

  const serverSettingsMembersError = getServerSettingsMembersError();
  const membersServerKey = serverSettingsServerKey ?? selectedServerKey;
  const isConversationOpen = conversation !== null || forumScreen !== null;
  // Wide layouts show members beside the channel instead of on their own page
  const isMembersPageOpen =
    (route.screen === "channel-members" || route.screen === "dm-members") &&
    isConversationOpen &&
    hasMembers &&
    !isWideLayout;

  // Wide layouts show members beside the channel, so drop the members page
  // route to keep the pane toggle in charge
  useEffect(() => {
    if (isWideLayout && route.screen === "channel-members") {
      navigate(
        {
          screen: "channel",
          serverRef: route.serverRef,
          channelId: route.channelId,
        },
        "replace"
      );
    }
    if ((isWideLayout || !hasMembers) && route.screen === "dm-members") {
      navigate({ screen: "dm", dmChannelRef: route.dmChannelRef }, "replace");
    }
  }, [hasMembers, isWideLayout, navigate, route]);

  useEffect(() => {
    if (route.screen === "auth") {
      document.title = "Account | RuneLink";
      return;
    }

    if (route.screen === "thread-settings") {
      document.title = selectedThread
        ? `${threadTitle(selectedThread)} Settings | RuneLink`
        : `${selectedForum === undefined ? "Thread" : "Post"} Settings | RuneLink`;
      return;
    }

    if (isChannelSettingsOpen && channelSettingsChannel) {
      document.title = `${channelSettingsChannel.title} Settings | RuneLink`;
      return;
    }

    if (isServerSettingsOpen && serverSettingsServer) {
      document.title = `${serverSettingsServer.server.title} Settings | RuneLink`;
      return;
    }

    if (isDmView) {
      if (conversation?.kind !== "dm") {
        document.title = "Direct Messages | RuneLink";
        return;
      }
      document.title = isMembersPageOpen
        ? `Members | ${conversation.name}`
        : `${conversation.name} | RuneLink`;
      return;
    }

    if (!selectedServer) {
      document.title = "RuneLink";
      return;
    }

    if (selectedForum && forumScreen !== null) {
      const title = {
        channel: selectedForum.title,
        "new-post": "New Post",
        "channel-members": "Members",
      }[forumScreen];
      document.title = `${title} | ${selectedServer.server.title}`;
      return;
    }

    if (conversation?.kind === "thread") {
      document.title = `${threadTitle(conversation.thread)} | ${selectedServer.server.title}`;
      return;
    }

    if (!selectedChannel) {
      document.title = selectedServer.server.title;
      return;
    }

    if (isMembersPageOpen) {
      document.title = `Members | ${selectedServer.server.title}`;
      return;
    }

    document.title = `#${selectedChannel.title} | ${selectedServer.server.title}`;
  }, [
    conversation,
    isDmView,
    isMembersPageOpen,
    isChannelSettingsOpen,
    channelSettingsChannel,
    isServerSettingsOpen,
    forumScreen,
    route.screen,
    selectedChannel,
    selectedForum,
    selectedServer,
    selectedThread,
    serverSettingsServer,
  ]);

  useEffect(() => {
    if (membersServerKey == null) return;

    const server = hydratedServerByKey[membersServerKey] ?? null;
    if (server == null) return;

    if (!activeAccount || connectionStatus !== "connected") {
      return;
    }

    if (
      hasFetchedMembersByServerKey[membersServerKey] ||
      pendingMembersServerKeysRef.current.has(membersServerKey) ||
      membersServerKey in membersErrorByServerKey
    ) {
      return;
    }

    pendingMembersServerKeysRef.current.add(membersServerKey);
    void runPromise(
      fetchMembersByServer(server.server).pipe(
        // Shown in the members list
        Effect.catch((error) =>
          Effect.sync(() => {
            setMembersErrorByServerKey((errors) => ({
              ...errors,
              [membersServerKey]: requestFailureMessage(error),
            }));
          })
        ),
        Effect.ensuring(
          Effect.sync(() =>
            pendingMembersServerKeysRef.current.delete(membersServerKey)
          )
        )
      )
    );
  }, [
    activeAccount,
    connectionStatus,
    hydratedServerByKey,
    hasFetchedMembersByServerKey,
    membersErrorByServerKey,
    membersServerKey,
  ]);

  // Leave a DM the account isn't in, such as one it left, once its current
  // DMs show it
  useEffect(() => {
    if (
      openDmChannelRef !== null &&
      dmMemberships !== null &&
      !areDmMembershipsStale &&
      openDmMembership === undefined
    ) {
      navigate({ screen: "dms" }, "replace");
    }
  }, [
    areDmMembershipsStale,
    dmMemberships,
    navigate,
    openDmChannelRef,
    openDmMembership,
  ]);

  // By host and ID, since the conversation changes with its members too
  const conversationTextChannel = conversation
    ? conversationTextChannelRef(conversation)
    : null;
  const selectedHost = conversationTextChannel?.host ?? null;
  const selectedTextChannelId = conversationTextChannel?.id ?? null;
  const selectedTextChannelRef = useMemo(
    () =>
      selectedHost === null || selectedTextChannelId === null
        ? null
        : { host: selectedHost, id: selectedTextChannelId },
    [selectedHost, selectedTextChannelId]
  );
  const selectedTextChannelKey = selectedTextChannelRef
    ? resourceKey(selectedTextChannelRef)
    : null;
  // Background prefetches should not rerender the selected conversation.
  const loadedMessages =
    useAtomValue(messagesAtom, (state) =>
      selectedTextChannelKey === null
        ? undefined
        : state.messagesByTextChannelKey[selectedTextChannelKey]
    ) ?? EMPTY_MESSAGES;
  const messageWindow = useAtomValue(messagesAtom, (state) =>
    selectedTextChannelKey === null
      ? undefined
      : state.windowByTextChannelKey[selectedTextChannelKey]
  );
  const messageJump = useAtomValue(messagesAtom, (state) =>
    selectedTextChannelKey === null
      ? undefined
      : state.jumpByTextChannelKey[selectedTextChannelKey]
  );
  // Messages carry copies of their authors, who may have been deleted since
  const selectedMessages = useMemo(
    () =>
      withoutDeletedAuthors(
        deletedUntilByRefKey,
        windowMessages(loadedMessages, messageWindow)
      ),
    [deletedUntilByRefKey, loadedMessages, messageWindow]
  );
  const isMessagesLoading = useAtomValue(messagesAtom, (state) =>
    selectedTextChannelKey === null
      ? false
      : (state.isLoadingByTextChannelKey[selectedTextChannelKey] ?? false)
  );
  const hasFetchedSelectedMessages = messageWindow !== undefined;
  const messagesError = useAtomValue(messagesAtom, (state) =>
    selectedTextChannelKey === null
      ? null
      : (state.errorByTextChannelKey[selectedTextChannelKey] ?? null)
  );

  useEffect(() => {
    if (selectedTextChannelRef === null || connectionStatus !== "connected") {
      return;
    }
    // A prefetch for a channel the app didn't open on goes unused.
    cancelChannelNavigationPrefetchExceptFor(selectedTextChannelRef);

    void runPromise(
      loadOpenedMessages(selectedTextChannelRef).pipe(
        // The store shows the error in the message pane.
        Effect.ignore
      )
    );
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Load the channel again once its messages are removed, such as when its server is left and joined again.
  }, [connectionStatus, hasFetchedSelectedMessages, selectedTextChannelRef]);

  // A message link opens once: moving to the message if it isn't loaded, or
  // stopping a move elsewhere if it is. Unloading it later or rendering again
  // doesn't move the reader back. Opening another stops moving to this one,
  // even in another channel.
  const openedTargetRef = useRef<{
    textChannelRef: TextChannelRef;
    key: string;
  } | null>(null);
  const openMessage = useCallback(
    (
      textChannelRef: TextChannelRef,
      messageId: MessageId,
      loaded: Message | undefined
    ) => {
      if (openedTargetRef.current !== null) {
        cancelJumpToMessage(openedTargetRef.current.textChannelRef);
      }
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
    []
  );

  // Opens a message that isn't shown, such as a reply's original. Opening it
  // again, such as after it unloads or fails to load, moves to it again.
  // Stable for the memoized message rows.
  const handleOpenMessage = useCallback(
    (messageId: MessageId) => {
      if (!conversation || selectedTextChannelRef === null) return;
      navigate({ ...conversationRoute(conversation), messageId }, "push");
      openMessage(selectedTextChannelRef, messageId, undefined);
    },
    [conversation, navigate, openMessage, selectedTextChannelRef]
  );

  // A link opened by navigating, such as in a new tab or going back
  const targetMessageId = getTargetMessageId();
  const targetMessage =
    targetMessageId === null
      ? undefined
      : selectedMessages.find((message) => message.id === targetMessageId);
  useEffect(() => {
    const target =
      targetMessageId === null || selectedTextChannelRef === null
        ? null
        : `${resourceKey(selectedTextChannelRef)}/${targetMessageId}`;
    // Such as going back from the link, or to another one that is still
    // loading
    if (
      openedTargetRef.current !== null &&
      openedTargetRef.current.key !== target
    ) {
      cancelJumpToMessage(openedTargetRef.current.textChannelRef);
      openedTargetRef.current = null;
    }
    if (
      targetMessageId === null ||
      selectedTextChannelRef === null ||
      connectionStatus !== "connected" ||
      !hasFetchedSelectedMessages ||
      openedTargetRef.current !== null
    ) {
      return;
    }
    openMessage(selectedTextChannelRef, targetMessageId, targetMessage);
  }, [
    connectionStatus,
    hasFetchedSelectedMessages,
    openMessage,
    selectedTextChannelRef,
    targetMessage,
    targetMessageId,
  ]);

  function handleLoadOlderMessages() {
    if (selectedTextChannelRef === null) return;
    void runPromise(
      fetchOlderMessages(selectedTextChannelRef).pipe(
        // The store shows the error above the messages.
        Effect.ignore
      )
    );
  }

  function handleLoadNewerMessages() {
    if (selectedTextChannelRef === null) return;
    void runPromise(
      fetchNewerMessages(selectedTextChannelRef).pipe(
        // The store shows the error below the messages.
        Effect.ignore
      )
    );
  }

  function handleJumpToPresent() {
    if (selectedTextChannelRef !== null) jumpTo(selectedTextChannelRef, null);
  }

  const connectedAccountKey = connectedAccount
    ? `${connectedAccount.name}@${connectedAccount.host}`
    : null;
  // Selecting a saved account (which prefills the form) returns once it is
  // ready, even if it was already active. Adding an account stays here until
  // a different account is ready.
  const switchedToReadyAccount =
    route.screen === "auth" &&
    Boolean(manageOriginAccountKey) &&
    Boolean(activeAccount) &&
    isSignedIn &&
    (shouldPrefillAccount || activeAccountKey !== manageOriginAccountKey) &&
    connectedAccountKey === activeAccountKey &&
    connectionStatus === "connected";

  useEffect(() => {
    if (!switchedToReadyAccount) {
      return;
    }
    const destination: AppRoute = authReturnRouteRef.current ?? {
      screen: "home",
    };
    authReturnRouteRef.current = null;
    navigate(destination, "push");
  }, [navigate, switchedToReadyAccount]);

  const shouldShowAuthScreen =
    route.screen === "auth" || !activeAccount || !isSignedIn;
  function renderMemberList() {
    if (isDmView) {
      return openDmChannel ? (
        <DmMemberList
          dmChannel={openDmChannel}
          {...openDmMembers}
          canModerateMembers={isOpenDmAdmin}
        />
      ) : null;
    }
    return selectedServer && selectedServerKey != null ? (
      <ServerMemberList
        serverRef={selectedServer.server}
        members={membersByServerKey[selectedServerKey] ?? []}
        isLoading={isLoadingMembersByServerKey[selectedServerKey] ?? false}
        error={membersErrorByServerKey[selectedServerKey] ?? null}
        canModerateMembers={canDeleteSelectedServer}
      />
    ) : null;
  }

  function handleOpenAuth(prefillAccount: boolean) {
    cancelPendingAuthentication();
    // Cleared here rather than by the auth screen, so the reason a session
    // ended stays visible when the app opens the screen itself
    setAuthError(null);
    const currentRoute = getCurrentRoute();
    if (currentRoute.screen !== "auth") {
      authReturnRouteRef.current = currentRoute;
    }
    setManageOriginAccountKey(activeAccountKey);
    setShouldPrefillAccount(prefillAccount);
    setManageSessionId((value) => value + 1);
    navigate({ screen: "auth" }, "push");
  }

  function handleSelectServer(serverRef: ServerRef) {
    const channelId =
      selectedChannelIdByServerKey[resourceKey(serverRef)] ?? null;
    navigate(getContentRoute(serverRef, channelId), "push");
  }

  function handleSelectChannel(channel: ServerChannel) {
    navigate(
      {
        screen: "channel",
        serverRef: serverRefOf(channel),
        channelId: channel.id,
      },
      "push"
    );
  }

  function handleDeselectChannel() {
    if (isDmView) {
      navigate({ screen: "dms" }, "push");
      return;
    }
    if (conversation?.kind === "thread") {
      const { channel } = conversation;
      navigate(
        threadBackRoute(serverRefOf(channel), channel.id, window.history.state),
        "push"
      );
      return;
    }
    if (!selectedServer) {
      return;
    }

    navigate({ screen: "server", serverRef: selectedServer.server }, "push");
  }

  function handleOpenMembers() {
    if (openDmChannelRef !== null) {
      navigate(
        { screen: "dm-members", dmChannelRef: openDmChannelRef },
        "push"
      );
      return;
    }
    if (selectedServerRef == null || selectedChannelId == null) {
      return;
    }

    navigate(
      {
        screen: "channel-members",
        serverRef: selectedServerRef,
        channelId: selectedChannelId,
      },
      "push"
    );
  }

  function handleOpenChannelSettings(channel: ServerChannel) {
    navigate(
      {
        screen: "channel-settings",
        serverRef: serverRefOf(channel),
        channelId: channel.id,
      },
      "push"
    );
  }

  function handleOpenServerSettings(serverRef: ServerRef) {
    navigate({ screen: "server-settings", serverRef }, "push");
  }

  function handleBackToContent() {
    backOrReplace(
      openDmChannelRef === null
        ? getContentRoute(selectedServerRef, selectedChannelId)
        : { screen: "dm", dmChannelRef: openDmChannelRef }
    );
  }

  function handleSelectDm(dmChannel: DmChannel) {
    navigate({ screen: "dm", dmChannelRef: dmChannel }, "push");
  }

  function handleCreateDm(newDmChannel: NewDmChannel): RequestEffect<void> {
    return openDmChannelEffect(newDmChannel).pipe(
      Effect.tap((dmChannel) =>
        Effect.sync(() => {
          handleSelectDm(dmChannel);
        })
      ),
      Effect.asVoid
    );
  }

  // Stable, so that the member menus reading it don't render again with App
  const handleOpenDm = useCallback(
    (userRef: UserRef) => {
      void runPromise(
        openDmChannelEffect({ kind: "one_to_one", user_ref: userRef }).pipe(
          Effect.match({
            onSuccess: (dmChannel) => {
              navigate({ screen: "dm", dmChannelRef: dmChannel }, "push");
            },
            onFailure: (error) => {
              toastFailure(
                `Couldn't message ${userName(getState(usersAtom).userByRefKey, userRef)}`,
                error,
                // Only the user can be missing, as the DM channel is new
                error._tag === "RunelinkNotFoundError"
                  ? UNKNOWN_USER_MESSAGE
                  : undefined
              );
            },
          })
        )
      );
    },
    [navigate]
  );

  function handleCloseAuthScreen() {
    authReturnRouteRef.current = null;
    setManageOriginAccountKey(null);
    setShouldPrefillAccount(true);
    backOrReplace(dmsRoute);
  }

  // Stable, for the memoized message rows
  const handleOpenRoute = useCallback(
    (nextRoute: AppRoute) => {
      navigate(nextRoute, "push");
    },
    [navigate]
  );

  function handleSelectThread(thread: ServerThread) {
    navigate(threadRoute(thread), "push");
  }

  function handleOpenThreadSettings(thread: ServerThread) {
    navigate({ ...threadRoute(thread), screen: "thread-settings" }, "push");
  }

  function handleStartThread(
    starter: Message,
    body: string,
    key: MessageIdempotencyKey
  ) {
    // Fails so that the draft is kept
    if (!activeAccount || conversation?.kind !== "channel") {
      return Effect.fail(new NotConnectedError());
    }
    const { channel } = conversation;
    return createThread(channel, {
      starter_message_id: starter.id,
      first_message: { author: activeAccount, body, idempotency_key: key },
    }).pipe(
      Effect.tap(({ thread }) =>
        Effect.sync(() => {
          // Unless the reader moved on while it was created
          const current = getCurrentRoute();
          if (
            current.screen === "channel" &&
            sameResource(current.serverRef, serverRefOf(channel)) &&
            current.channelId === channel.id
          ) {
            navigate(threadRoute(thread), "push");
          }
        })
      ),
      Effect.asVoid
    );
  }

  function handleSendMessage(
    body: string,
    replyTo: MessageId | null
  ): RequestEffect<void> {
    if (!activeAccount || selectedTextChannelRef === null) {
      return Effect.void;
    }
    return createMessage(selectedTextChannelRef, {
      author: activeAccount,
      body,
      reply_to: replyTo,
    }).pipe(Effect.asVoid);
  }

  const handleCreateChannel = withCreateChannelSpan(function* (
    server: Server,
    kind: ServerChannelKind,
    title: string,
    parentChannelId: ServerChannelId | null
  ) {
    const channel = yield* createChannel(server, {
      kind,
      title,
      description: null,
      parent_channel_id: parentChannelId,
    });
    if (!isParentChannel(channel)) return;

    navigate(
      { screen: "channel", serverRef: server, channelId: channel.id },
      "push"
    );
  });

  const handleDeleteChannel = withDeleteChannelSpan(function* (
    channel: ServerChannel
  ) {
    const serverRef = serverRefOf(channel);
    const server = hydratedServerByKey[resourceKey(serverRef)]?.server;
    const currentAccount = authAtom.pipe(getState, getActiveAccount);
    // The account changed, or the server was removed, since the
    // confirmation opened
    if (
      !activeAccount ||
      !currentAccount ||
      userRefKey(currentAccount) !== userRefKey(activeAccount) ||
      server == null
    ) {
      return yield* new SessionChangedError();
    }
    yield* deleteChannel(channel);
    const accountAfterDelete = authAtom.pipe(getState, getActiveAccount);
    if (
      !accountAfterDelete ||
      userRefKey(accountAfterDelete) !== userRefKey(activeAccount)
    ) {
      return undefined;
    }
    // Now, since the update may come later
    removeChannelState(serverRefOf(channel), channel.id);
    const current = getCurrentRoute();
    if (
      current.screen === "channel-settings" &&
      sameResource(current.serverRef, serverRef) &&
      current.channelId === channel.id
    ) {
      navigate({ screen: "server", serverRef }, "replace");
    }
    return undefined;
  });

  const handleCreateServer = withCreateServerSpan(function* (
    host: Host,
    title: string,
    description: string
  ) {
    if (!activeAccount) return;

    const targetHost = getTargetHost(host, activeAccount.host);
    const server = yield* createServer(
      {
        title,
        description: description.trim() || null,
        default_channels: true,
      },
      targetHost
    );

    // The server exists now, so a failed channel load shows in its channel
    // list rather than failing the create
    yield* loadServerDetails(server, setServerErrorByKey);
    navigate({ screen: "server", serverRef: server }, "push");
  });

  function handleSearchServers(host: Host): RequestEffect<readonly Server[]> {
    if (!activeAccount) return Effect.succeed([]);
    return fetchServers(getTargetHost(host, activeAccount.host));
  }

  const handleJoinServer = withJoinServerSpan(function* (serverRef: ServerRef) {
    if (!activeAccount) return;

    debugRunelink("join server start", {
      serverKey: resourceKey(serverRef),
      activeAccount,
    });

    yield* upsertMembership({
      user_ref: activeAccount,
      server_ref: { host: serverRef.host, id: serverRef.id },
      role: "member",
    });
    // The membership exists now, so a failed channel load shows in the
    // server's channel list rather than failing the join
    yield* loadServerDetails(serverRef, setServerErrorByKey);
    debugRunelink("join server finished", {
      serverKey: resourceKey(serverRef),
      activeAccount,
    });
    navigate({ screen: "server", serverRef }, "push");
  });

  function handleLeaveServer(serverRef: ServerRef): RequestEffect<void> {
    if (!activeAccount) return Effect.void;
    return deleteMembership(serverRef, activeAccount);
  }

  function renderMainContent() {
    if (shouldShowAuthScreen) {
      return (
        <AuthScreen
          key={`${manageSessionId}:${activeAccount ? `${activeAccount.name}@${activeAccount.host}` : "no-account"}`}
          canClose={Boolean(activeAccount) && isSignedIn}
          prefillAccount={shouldPrefillAccount}
          onDone={() => {
            setManageOriginAccountKey(null);
            setShouldPrefillAccount(true);
            const destination: AppRoute = authReturnRouteRef.current ?? {
              screen: "home",
            };
            authReturnRouteRef.current = null;
            navigate(destination, "push");
          }}
          onBack={handleCloseAuthScreen}
        />
      );
    }
    if (route.screen === "thread-settings") {
      return (
        <ThreadSettingsPage
          key={`${activeAccountKey}:${route.serverRef.host}:${route.threadId}`}
          thread={selectedThread}
          canManage={canManageSelectedThread}
          canDelete={canDeleteSelectedThread}
          isPost={selectedForum !== undefined}
          onDone={() => {
            backOrReplace({ ...route, screen: "thread" });
          }}
          onDeleted={() => {
            // Unless the user left the page meanwhile
            const current = getCurrentRoute();
            if (
              current.screen === "thread-settings" &&
              sameResource(current.serverRef, route.serverRef) &&
              current.threadId === route.threadId
            ) {
              navigate(
                getContentRoute(route.serverRef, route.channelId),
                "replace"
              );
            }
          }}
        />
      );
    }
    if (route.screen === "channel-settings") {
      return (
        <ChannelSettingsPage
          key={`${activeAccountKey}:${resourceKey(route.serverRef)}:${route.channelId}`}
          channel={channelSettingsChannel}
          isLoading={
            !(channelSettingsError != null && channelSettingsError !== "") &&
            (isServersLoading || isChannelSettingsServerHydrating)
          }
          error={channelSettingsError}
          canManage={
            channelSettingsServer
              ? canManageServer(channelSettingsServer.server)
              : false
          }
          onDone={() => {
            backOrReplace(
              channelSettingsChannel !== null &&
                isParentChannel(channelSettingsChannel)
                ? {
                    screen: "channel",
                    serverRef: route.serverRef,
                    channelId: route.channelId,
                  }
                : getContentRoute(selectedServerRef, selectedChannelId)
            );
          }}
          onDeleteChannel={handleDeleteChannel}
          onOpenRoute={handleOpenRoute}
        />
      );
    }
    if (isServerSettingsOpen) {
      return (
        <ServerSettingsPage
          server={serverSettingsServer}
          members={serverSettingsMembers}
          isLoadingMembers={isLoadingServerSettingsMembers}
          membersError={serverSettingsMembersError}
          onDone={handleBackToContent}
        />
      );
    }
    if (selectedForum && forumScreen === "new-post") {
      const channel = selectedForum;
      return (
        <NewPostPage
          key={`${activeAccountKey}:${resourceKey(channel)}`}
          channel={channel}
          activeAccount={activeAccount}
          onBack={() => {
            backOrReplace(getContentRoute(serverRefOf(channel), channel.id));
          }}
          onCreated={(thread) => {
            // Unless the user left the page meanwhile
            const current = getCurrentRoute();
            if (
              current.screen === "new-post" &&
              sameResource(current.serverRef, serverRefOf(channel)) &&
              current.channelId === channel.id
            ) {
              navigate(threadRoute(thread), "replace");
            }
          }}
        />
      );
    }
    if (
      selectedForum &&
      forumScreen === "channel" &&
      !isServersLoading &&
      serversError === null
    ) {
      return (
        <ForumPane
          key={`${activeAccountKey}:${resourceKey(selectedForum)}`}
          channel={selectedForum}
          canManage={canDeleteSelectedServer}
          activeAccount={activeAccount}
          onOpenRoute={handleOpenRoute}
          onDeselectChannel={handleDeselectChannel}
          onEditChannel={handleOpenChannelSettings}
        />
      );
    }
    if (isMembersPageOpen) {
      return (
        <MembersPage
          // Only explicit titles, not names derived from the members
          subtitle={
            conversation?.kind === "dm"
              ? (dmGroupTitle(conversation.dmChannel) ?? undefined)
              : selectedServer?.server.title
          }
          onBack={handleBackToContent}
        >
          {renderMemberList()}
        </MembersPage>
      );
    }
    return (
      <MessagesPane
        conversation={conversation}
        selectedMessages={selectedMessages}
        targetMessageId={targetMessageId}
        hasLoadedMessages={hasFetchedSelectedMessages}
        isSidebarLoading={isDmView ? false : isServersLoading}
        sidebarError={isDmView ? null : serversError}
        emptyState={getEmptyState()}
        isMessagesLoading={isMessagesLoading}
        messagesError={messagesError}
        messageWindow={messageWindow}
        messageJump={messageJump}
        onLoadOlderMessages={handleLoadOlderMessages}
        onLoadNewerMessages={handleLoadNewerMessages}
        onJumpToPresent={handleJumpToPresent}
        onOpenMessage={handleOpenMessage}
        activeAccount={activeAccount}
        canModerateMessages={canModerateSelectedMessages}
        canModerateMembers={isOpenDmAdmin || canDeleteSelectedServer}
        canDeleteChannel={canDeleteSelectedServer}
        onDeselectChannel={handleDeselectChannel}
        onSendMessage={handleSendMessage}
        onStartThread={handleStartThread}
        canManageThread={canManageSelectedThread}
        onOpenThreadSettings={handleOpenThreadSettings}
        onOpenRoute={handleOpenRoute}
        onDeleteChannel={handleDeleteChannel}
        onEditChannel={handleOpenChannelSettings}
        onDeleteMessage={deleteMessage}
        membersPane={isWideLayout && hasMembers ? renderMemberList() : null}
        onOpenMembers={hasMembers ? handleOpenMembers : undefined}
      />
    );
  }

  function getTargetMessageId(): MessageId | null {
    if (route.screen === "dm") {
      return conversation?.kind === "dm" ? (route.messageId ?? null) : null;
    }
    if (route.screen === "thread") {
      return conversation?.kind === "thread" ? (route.messageId ?? null) : null;
    }
    return route.screen === "channel" &&
      resourceKey(route.serverRef) === selectedServerKey &&
      route.channelId === selectedChannel?.id
      ? (route.messageId ?? null)
      : null;
  }

  function getEmptyState() {
    if (isThreadOpen) {
      return selectedForum === undefined
        ? { header: "Thread", title: "Loading thread..." }
        : { header: "Post", title: "Loading post..." };
    }
    if (isDmView) {
      if (dmMemberships !== null) {
        return { header: "Direct Messages", title: "No DM selected" };
      }
      return dmsError === null
        ? { header: "Direct Messages", title: "Loading DMs..." }
        : {
            header: "Direct Messages",
            title: "Unable to load your DMs",
            description: dmsError,
          };
    }
    return hydratedServers.length === 0
      ? {
          header: "Choose a channel",
          title: "No servers yet",
          description:
            "Join or create a server to start browsing channels and messages.",
        }
      : {
          header: "Choose a channel",
          title: "No channel selected",
          description:
            "Pick a channel in the sidebar to load its conversation.",
        };
  }

  function sidebarLayoutClass() {
    if (shouldShowAuthScreen) return "flex w-auto";
    if (isServerSettingsOpen || isChannelSettingsOpen) return "hidden";
    if (isConversationOpen) return "hidden sm:flex";
    return "flex w-full sm:w-auto";
  }

  return (
    <OpenDmContext value={handleOpenDm}>
      <div className="flex h-(--app-height) overflow-hidden bg-background">
        <div className={["min-w-0 shrink-0", sidebarLayoutClass()].join(" ")}>
          <Sidebar
            servers={hydratedServers}
            selectedServerKey={selectedServerKey}
            selectedChannelId={selectedChannelId}
            selectedThreadId={
              isThreadOpen ? (selectedThread?.id ?? null) : null
            }
            selectedChannelIdByServerKey={selectedChannelIdByServerKey}
            isLoading={isServersLoading}
            error={serversError ?? selectedServerError}
            isSelectedServerHydrating={isSelectedServerHydrating}
            activeHost={activeAccount?.host ?? null}
            accountRailOnly={shouldShowAuthScreen}
            isDmsSelected={isDmView}
            dmsPanel={
              <DmSidebarPanel
                memberships={dmMemberships}
                error={dmsError}
                onRetry={
                  dmMembershipsError === null
                    ? undefined
                    : () => {
                        void runPromise(loadDmMemberships.pipe(Effect.ignore));
                      }
                }
                selectedDmChannelRef={openDmChannelRef}
                onSelectDm={handleSelectDm}
                onCreateDm={handleCreateDm}
              />
            }
            dmsHref={getAppRoutePath(dmsRoute)}
            onSelectDms={() => {
              navigate(dmsRoute, "push");
            }}
            onSelectDm={handleSelectDm}
            onManageAccounts={() => {
              handleOpenAuth(false);
            }}
            onSelectAccount={() => {
              handleOpenAuth(true);
            }}
            onSelectServer={handleSelectServer}
            onSelectChannel={handleSelectChannel}
            onCreateServer={handleCreateServer}
            onSearchServers={handleSearchServers}
            onJoinServer={handleJoinServer}
            onOpenServerSettings={handleOpenServerSettings}
            onLeaveServer={handleLeaveServer}
            canManageChannels={canDeleteSelectedServer}
            canManageServer={canManageServer}
            onCreateChannel={handleCreateChannel}
            onDeleteChannel={handleDeleteChannel}
            onEditChannel={handleOpenChannelSettings}
            onMoveChannel={handleMoveChannel}
            onSelectThread={handleSelectThread}
            onOpenThreadSettings={handleOpenThreadSettings}
          />
        </div>

        <main
          className={[
            "min-h-0 min-w-0 overflow-hidden",
            shouldShowAuthScreen ||
            isConversationOpen ||
            isServerSettingsOpen ||
            isChannelSettingsOpen
              ? "flex flex-1"
              : "hidden flex-1 sm:flex",
          ].join(" ")}
        >
          {renderMainContent()}
        </main>
      </div>
    </OpenDmContext>
  );
}
