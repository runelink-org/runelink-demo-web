import {
  cancelChannelNavigationPrefetch,
  rememberChannelNavigationHints,
} from "@/lib/channel-navigation-hints";
import { prefetchOpeningChannel } from "@/lib/channel-prefetch";
import { ChannelSettingsPage } from "@/components/channel-settings/ChannelSettingsPage";
import { ThreadSettingsPage } from "@/components/threads/ThreadSettingsPage";
import {
  serverRefOf,
  resourceKey,
  textChannelRefOf,
  threadTitle,
} from "@runelink/sdk";
import type {
  DmChannel,
  Host,
  Message,
  NewMessage,
  MessageId,
  NewDmChannel,
  ResourceKey,
  Server,
  ServerChannel,
  ServerChannelId,
  ServerChannelKind,
  ServerChannelMove,
  ServerId,
  ServerPreview,
  ServerRef,
  ServerThread,
  ServerVisibility,
  ServerWithChannels,
  UserRef,
} from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { toast } from "sonner";
import { AccountSettingsPage } from "@/components/account-settings/AccountSettingsPage";
import { AuthorizePage } from "@/components/AuthorizePage";
import { AuthScreen } from "@/components/AuthScreen";
import { DmMemberList } from "@/components/dms/DmMemberList";
import { DmSettingsPage } from "@/components/dms/DmSettingsPage";
import { DmSidebarPanel } from "@/components/dms/DmSidebarPanel";
import { useDmMembers } from "@/components/dms/use-dm-members";
import { JoinServerPage } from "@/components/JoinServerPage";
import { MembersPage } from "@/components/members/MembersPage";
import { MembersPaneLayout } from "@/components/members/MembersPane";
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
  isServerRoute,
  isDmRoute,
  isSamePage,
  threadOriginRoute,
} from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import {
  createChannel,
  deleteChannel,
  moveChannel,
} from "@/lib/channels-store";
import { threadRoute } from "@/lib/conversation";
import type { Conversation } from "@/lib/conversation";
import {
  dmChannelsAtom,
  findDmMembership,
  loadDmMemberships,
  openDmChannel as openDmChannelEffect,
} from "@/lib/dm-channels-store";
import { dmChannelDisplay, dmGroupTitle } from "@/lib/dm-display";
import { fetchLogins } from "@/lib/logins-store";
import { messagesAtom } from "@/lib/messages-store";
import { navigationAtom } from "@/lib/navigation-store";
import {
  loadReadPositions,
  readPositionsAtom,
  refreshStaleReadPositions,
} from "@/lib/read-positions-store";
import { DEFAULT_POST_LIST_QUERY } from "@/lib/post-list-query";
import { ProfileProvider } from "@/components/profiles/ProfileProvider";
import { OpenDmContext } from "@/lib/open-dm-context";
import { OpenLinkContext } from "@/lib/open-link-context";
import { PlaceContext } from "@/lib/place-context";
import type { Place } from "@/lib/place-context";
import { toastFailure } from "@/lib/toast-failure";
import {
  requestFailureMessage,
  UNKNOWN_USER_MESSAGE,
} from "@/lib/request-failure";
import { awaitReplyBatch } from "@/lib/reply-batch";
import {
  cancelPendingAuthentication as cancelPendingAuthenticationEffect,
  connectionAtom,
  NotConnectedError,
  SessionChangedError,
  waitForAtom,
} from "@/lib/runelink-session";
import type { RequestEffect } from "@/lib/runelink-session";
import {
  deleteMembership,
  fetchMembersByServer,
  fetchMembershipsByUser,
  membershipsAtom,
  createMembership,
  moveServer,
} from "@/lib/memberships-store";
import { debugRunelink, reportRunelinkFailure } from "@/lib/runelink-debug";
import { sameResource, userRefKey } from "@/lib/runelink-store-utils";
import { NewPostPage } from "@/components/forums/NewPostPage";
import { DocumentPane } from "@/components/documents/DocumentPane";
import { ForumPane } from "@/components/forums/ForumPane";
import { useReadPost } from "@/lib/use-read-post";
import { runFork, runPromise, startApp } from "@/lib/runtime";
import { startTypingSender } from "@/lib/typing-sender";
import { createServer, fetchServers, serversAtom } from "@/lib/servers-store";
import { removeChannelState } from "@/lib/runelink-updates";
import { useAppNavigation } from "@/lib/use-app-navigation";
import { useOpenThread } from "@/lib/use-open-thread";
import { isThreadOf } from "@/lib/thread-state";
import { createThread, loadServerWithThreads } from "@/lib/threads-store";
import { sameUserRef } from "@/lib/account-storage";
import { useIsWideLayout } from "@/lib/use-wide-layout";
import { fetchUserByRef, usersAtom, userName } from "@/lib/users-store";

function cancelPendingAuthentication() {
  runFork(cancelPendingAuthenticationEffect);
}

function getTargetHost(serverHost: Host, activeHost: Host): Host | null {
  return serverHost === activeHost ? null : serverHost;
}

// How long the other servers wait for the open one and its messages to load
const OPENING_SERVER_HEAD_START = "3 seconds";

// The servers being loaded, which the effect that loads missing ones skips
const pendingServerDetails = new Set<ResourceKey<ServerId>>();

const untilServerSelected = (serverRef: ServerRef) =>
  waitForAtom(navigationAtom, ({ selectedServerRef }) =>
    sameResource(selectedServerRef, serverRef) ? Effect.void : undefined
  );

// Waits for the messages of the text channel that a route opens, if its server
// has loaded, or for them to fail to load
const untilMessagesLoaded = (route: AppRoute) =>
  Effect.suspend(() => {
    if (route.screen !== "channel") return Effect.void;
    const channel = getState(serversAtom).serverWithChannelsByKey[
      resourceKey(route.serverRef)
    ]?.channels.find(({ id }) => id === route.channelId);
    if (channel?.kind !== "text") return Effect.void;
    const key = resourceKey(textChannelRefOf(channel));
    return waitForAtom(messagesAtom, (state) =>
      key in state.windowByTextChannelKey ||
      (state.errorByTextChannelKey[key] ?? null) !== null
        ? Effect.void
        : undefined
    );
  });

// Loads a server's channels and threads. A failure, such as on an unreachable
// peer host, is recorded for the channel list rather than returned.
function loadServerDetails(
  serverRef: ServerRef,
  setServerErrorByKey: Dispatch<
    SetStateAction<Record<ResourceKey<ServerId>, string>>
  >,
  beforeApplying: Effect.Effect<void> = Effect.void
) {
  const key = resourceKey(serverRef);
  return Effect.sync(() => pendingServerDetails.add(key)).pipe(
    Effect.andThen(loadServerWithThreads(serverRef, beforeApplying)),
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

// Where to return to after logging in. Not to the account settings, which could
// then be of another account.
function authReturnRoute(route: AppRoute): AppRoute | null {
  return route.screen === "auth" || route.screen === "account-settings"
    ? null
    : route;
}

export function App() {
  const pendingMembersServerKeysRef = useRef<Set<ResourceKey<ServerId>>>(
    new Set()
  );
  const {
    route,
    navigate,
    getCurrentRoute,
    backOrReplace,
    leaveGoneThread,
    offerToJoin,
    reconcileServers,
  } = useAppNavigation();
  const previousRouteRef = useRef(route);
  const authReturnRouteRef = useRef<AppRoute | null>(authReturnRoute(route));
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
  const isAccountSettingsOpen = route.screen === "account-settings";
  // The account's settings aren't of a server either
  const isDmView = isDmRoute(route) || isAccountSettingsOpen;
  // A join link's server is only in the rail once the user is in it
  const openServerRef =
    route.screen === "join" ? route.serverRef : selectedServerRef;
  // Servers aren't selected while DMs are
  const selectedServerKey =
    isDmView || openServerRef == null ? null : resourceKey(openServerRef);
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
  const userByRefKey = useAtomValue(usersAtom, (state) => state.userByRefKey);
  const dmMemberships = useAtomValue(
    dmChannelsAtom,
    (state) => state.memberships
  );
  const areMembershipsStale = useAtomValue(
    membershipsAtom,
    (state) => state.areMembershipsStale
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
    if (
      (!activeAccount || !isSignedIn) &&
      route.screen !== "auth" &&
      // This page has its own login, for the app's host
      route.screen !== "authorize"
    ) {
      authReturnRouteRef.current = authReturnRoute(route);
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
    const openingRoute =
      currentRoute.screen === "auth"
        ? (authReturnRouteRef.current ?? currentRoute)
        : currentRoute;
    prefetchOpeningChannel(account, openingRoute);
    const accountKey = `${account.name}@${account.host}`;
    let isCancelled = false;
    const isOpening = (server: Server) =>
      isServerRoute(openingRoute) &&
      sameResource(server, openingRoute.serverRef);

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
      const servers = memberships.map(({ server }) => server);
      // Keeps the effect that loads missing servers from loading them sooner
      for (const server of servers) {
        pendingServerDetails.add(resourceKey(server));
      }
      // The open server and its messages load first, so that showing them
      // doesn't wait behind the others, unless its host is slow to respond or
      // another server is opened
      const openingLoad = yield* Effect.forkChild(
        Effect.forEach(
          servers.filter(isOpening),
          (server) =>
            loadServerDetails(server, setServerErrorByKey, awaitReplyBatch),
          { discard: true }
        ),
        { startImmediately: true }
      );
      const openingTurn = yield* Effect.forkChild(
        Fiber.await(openingLoad).pipe(
          Effect.andThen(untilMessagesLoaded(openingRoute)),
          // Sending many requests would keep the page from showing them yet
          Effect.andThen(Effect.sleep("100 millis")),
          Effect.timeoutOption(OPENING_SERVER_HEAD_START)
        ),
        { startImmediately: true }
      );
      yield* Effect.forEach(
        servers.filter((server) => !isOpening(server)),
        (server) =>
          Effect.raceFirst(
            Fiber.await(openingTurn),
            untilServerSelected(server)
          ).pipe(
            Effect.andThen(
              Effect.suspend(() =>
                isCancelled
                  ? Effect.void
                  : loadServerDetails(
                      server,
                      setServerErrorByKey,
                      awaitReplyBatch
                    )
              )
            )
          ),
        { concurrency: "unbounded", discard: true }
      );
      yield* Fiber.join(openingLoad);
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
      cancelChannelNavigationPrefetch();
    };
  }, [activeAccount, isSignedIn, connectionStatus, getCurrentRoute]);

  useEffect(() => {
    if (activeAccount && isSignedIn && connectionStatus === "connected") {
      rememberChannelNavigationHints(activeAccount, serverWithChannelsByKey);
    }
  }, [activeAccount, isSignedIn, connectionStatus, serverWithChannelsByKey]);

  // The sidebar's own load lists the memberships first and after reconnecting
  useEffect(() => {
    if (
      activeAccount &&
      isSignedIn &&
      connectionStatus === "connected" &&
      areMembershipsStale
    ) {
      void runPromise(
        fetchMembershipsByUser(activeAccount).pipe(
          Effect.repeat({
            while: () => getState(membershipsAtom).areMembershipsStale,
          }),
          Effect.ignore({
            log: "Warn",
            message: "Failed to reload memberships",
          })
        )
      );
    }
  }, [activeAccount, isSignedIn, connectionStatus, areMembershipsStale]);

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

  // Learns whether to list the account once it is no longer active. Until its
  // host says, it stays listed.
  useEffect(() => {
    // Not while still connected as the account before a switch
    if (
      activeAccount &&
      isSignedIn &&
      sameUserRef(connectedAccount, activeAccount)
    ) {
      void runPromise(
        fetchLogins().pipe(
          Effect.ignore({ log: "Warn", message: "Failed to load logins" })
        )
      );
    }
  }, [activeAccount, isSignedIn, connectedAccount]);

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
  const areMembershipsLoaded = activeMemberships !== undefined;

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

  // Once a host that may have been unreachable is back, loads what may lack it:
  // read positions, and servers that failed to load, whose unread badges need
  // their channels. Not while either loads, since that load may still fail to
  // reach the host.
  const areReadPositionsOutdated = useAtomValue(
    readPositionsAtom,
    (state) => state.isLoaded && state.isReloadNeeded
  );
  const shouldReloadAfterOutage = areReadPositionsOutdated && !isSidebarLoading;

  useEffect(() => {
    if (!activeAccount || connectionStatus !== "connected") {
      pendingServerDetails.clear();
      return;
    }

    // A server that failed to load is tried again when it's opened, or once
    // its host may be back
    const membershipsToFetch = missingMembershipServers.filter((membership) => {
      const key = resourceKey(membership.server);
      return (
        !pendingServerDetails.has(key) &&
        (shouldReloadAfterOutage ||
          key === selectedServerKey ||
          !(key in serverErrorByKey))
      );
    });

    if (membershipsToFetch.length === 0) {
      return;
    }

    for (const membership of membershipsToFetch) {
      void runPromise(
        loadServerDetails(
          membership.server,
          setServerErrorByKey,
          awaitReplyBatch
        )
      );
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies -- A failure must not try the open server again right away.
  }, [
    activeAccount,
    connectionStatus,
    missingMembershipServers,
    selectedServerKey,
    shouldReloadAfterOutage,
  ]);

  useEffect(() => {
    if (
      shouldReloadAfterOutage &&
      connectionStatus === "connected" &&
      // Reconnecting may have just started the load
      getState(readPositionsAtom).isReloadNeeded
    ) {
      void runPromise(loadReadPositions());
    }
  }, [shouldReloadAfterOutage, connectionStatus]);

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
      resolvedSidebarAccountKey !== activeAccountKey ||
      !areMembershipsLoaded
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
    areMembershipsLoaded,
    hydratedServers,
    isSidebarLoading,
    reconcileServers,
    resolvedSidebarAccountKey,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Reconcile the route when the stored channel selection changes.
    selectedChannelIdByServerKey,
    selectedServerKey,
  ]);

  // Without waiting for the servers that the user is in to load
  const isRouteOutsideServers =
    isServerRoute(route) &&
    connectionStatus === "connected" &&
    areMembershipsLoaded &&
    !areMembershipsStale &&
    !(resourceKey(route.serverRef) in hydratedServerByKey);
  useEffect(() => {
    if (isRouteOutsideServers) offerToJoin(hydratedServers);
  }, [hydratedServers, isRouteOutsideServers, offerToJoin]);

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
  // finishes, which can't start while the host is unreachable. Those that have
  // loaded already show, as do all of them while they load again, such as after
  // reconnecting.
  const hasLoadedServers = resolvedSidebarAccountKey === activeAccountKey;
  function getServersError() {
    if (hasLoadedServers) return sidebarError;
    if (connectionStatus === "connected" || areMembershipsLoaded) return null;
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
  const openChannel = selectedServer?.channels.find(
    (channel) => channel.id === selectedChannelId
  );
  const selectedChannel =
    openChannel?.kind === "text" ? openChannel : undefined;
  const selectedForum = openChannel?.kind === "forum" ? openChannel : undefined;
  const selectedDocument =
    openChannel?.kind === "document" ? openChannel : undefined;
  const selectedParentChannel = selectedChannel ?? selectedForum;
  const threadRouteOpen =
    (route.screen === "thread" || route.screen === "thread-settings") &&
    // Until the user joins its server, a thread can't load
    resourceKey(route.serverRef) in hydratedServerByKey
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
        leaveGoneThread(current.serverRef, current.channelId);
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
  const openDmChannelRef = "dmChannelRef" in route ? route.dmChannelRef : null;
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
  const placeServer = isServerSettingsOpen
    ? serverSettingsServer
    : selectedServer;
  const placeServerRef = placeServer?.server ?? null;
  const canModeratePlace =
    placeServer !== null && canManageServer(placeServer.server);
  const place: Place | null = useMemo(() => {
    if (openDmChannel !== null) {
      return {
        kind: "dm",
        dmChannel: openDmChannel,
        canModerateMembers: isOpenDmAdmin,
      };
    }
    if (placeServerRef === null || isAccountSettingsOpen) {
      return null;
    }
    return {
      kind: "server",
      serverRef: placeServerRef,
      canModerateMembers: canModeratePlace,
    };
  }, [
    canModeratePlace,
    isAccountSettingsOpen,
    isOpenDmAdmin,
    openDmChannel,
    placeServerRef,
  ]);
  const isChannelSettingsOpen =
    route.screen === "channel-settings" || route.screen === "thread-settings";
  // While the DM loads, or if the user isn't in it, the DM list shows instead
  const isDmSettingsOpen =
    route.screen === "dm-settings" && openDmChannel !== null;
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
  const serverSettingsMembersError =
    serverSettingsServerKey == null
      ? null
      : (membersErrorByServerKey[serverSettingsServerKey] ?? null);
  const membersServerKey = serverSettingsServerKey ?? selectedServerKey;
  const isConversationOpen =
    conversation !== null ||
    forumScreen !== null ||
    selectedDocument !== undefined;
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

    if (route.screen === "join") {
      document.title = "Join Server | RuneLink";
      return;
    }

    if (route.screen === "authorize") {
      document.title = "Connect App | RuneLink";
      return;
    }

    if (isAccountSettingsOpen) {
      document.title = "Account Settings | RuneLink";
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
      if (route.screen === "dm-settings") {
        document.title = `${conversation.name} Settings | RuneLink`;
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

    if (isMembersPageOpen) {
      document.title = `Members | ${selectedServer.server.title}`;
      return;
    }

    if (selectedDocument) {
      document.title = `${selectedDocument.title} | ${selectedServer.server.title}`;
      return;
    }

    if (!selectedChannel) {
      document.title = selectedServer.server.title;
      return;
    }

    document.title = `#${selectedChannel.title} | ${selectedServer.server.title}`;
  }, [
    conversation,
    isDmView,
    isMembersPageOpen,
    isAccountSettingsOpen,
    isChannelSettingsOpen,
    channelSettingsChannel,
    isServerSettingsOpen,
    forumScreen,
    route.screen,
    selectedChannel,
    selectedForum,
    selectedDocument,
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

  const openJoinedServer = useCallback(
    ({ serverRef, next }: Extract<AppRoute, { screen: "join" }>) => {
      navigate(
        next ?? getContentRoute(serverRef, selectedChannelId),
        "replace"
      );
    },
    [navigate, selectedChannelId]
  );

  // A join link to a server the user is in opens it, once its channels load
  useEffect(() => {
    if (
      route.screen === "join" &&
      selectedServer !== null &&
      !isSelectedServerHydrating
    ) {
      openJoinedServer(route);
    }
  }, [isSelectedServerHydrating, openJoinedServer, route, selectedServer]);

  const connectedAccountKey = connectedAccount
    ? `${connectedAccount.name}@${connectedAccount.host}`
    : null;
  // Selecting a saved account (which prefills the form) returns once it is
  // ready, even if it was already active. Adding an account stays here until
  // a different account is ready.
  const switchedToReadyAccount =
    route.screen === "auth" &&
    manageOriginAccountKey !== null &&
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
      authReturnRouteRef.current = authReturnRoute(currentRoute);
    }
    // Not null without an account, such as after deleting it, so that selecting
    // another one returns
    setManageOriginAccountKey(activeAccountKey ?? "");
    setShouldPrefillAccount(prefillAccount);
    setManageSessionId((value) => value + 1);
    navigate({ screen: "auth" }, "push");
  }

  const handleSelectServer = useCallback(
    (serverRef: ServerRef) => {
      const channelId =
        selectedChannelIdByServerKey[resourceKey(serverRef)] ?? null;
      navigate(getContentRoute(serverRef, channelId), "push");
    },
    [navigate, selectedChannelIdByServerKey]
  );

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
      const serverRef = serverRefOf(channel);
      // To the channel only if the thread was opened from it
      navigate(
        threadOriginRoute(serverRef, channel.id, window.history.state) ??
          getContentRoute(serverRef, null),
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

  // Kept the same, so the memoized DM links don't render with every navigation
  const handleSelectDm = useCallback(
    (dmChannel: DmChannel) => {
      navigate({ screen: "dm", dmChannelRef: dmChannel }, "push");
    },
    [navigate]
  );

  function handleOpenDmSettings(dmChannel: DmChannel) {
    navigate({ screen: "dm-settings", dmChannelRef: dmChannel }, "push");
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

  // Only changes with the selected channels, for the memoized message rows
  const handleOpenRoute = useCallback(
    (nextRoute: AppRoute) => {
      if (nextRoute.screen === "server") {
        handleSelectServer(nextRoute.serverRef);
        return;
      }
      if ("channelId" in nextRoute) {
        const { serverRef, channelId } = nextRoute;
        const server =
          getState(serversAtom).serverWithChannelsByKey[resourceKey(serverRef)];
        // Opening it would fall back to another channel
        if (server?.channels.every((channel) => channel.id !== channelId)) {
          toast("Channel not found");
          return;
        }
      }
      navigate(nextRoute, "push");
    },
    [handleSelectServer, navigate]
  );

  function handleSelectThread(thread: ServerThread) {
    navigate(threadRoute(thread), "push");
  }

  function handleOpenThreadSettings(thread: ServerThread) {
    navigate({ ...threadRoute(thread), screen: "thread-settings" }, "push");
  }

  function handleStartThread(starter: Message, firstMessage: NewMessage) {
    // Fails so that the draft is kept
    if (!activeAccount || conversation?.kind !== "channel") {
      return Effect.fail(new NotConnectedError());
    }
    const { channel } = conversation;
    return createThread(channel, {
      starter_message_id: starter.id,
      first_message: firstMessage,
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
      Effect.map((created) => created.first_message)
    );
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
    // Categories can't be opened
    if (channel.kind === "category") return;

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
    description: string,
    visibility: ServerVisibility
  ) {
    if (!activeAccount) return;

    const targetHost = getTargetHost(host, activeAccount.host);
    const server = yield* createServer(
      {
        title,
        description: description.trim() || null,
        visibility,
        default_channels: true,
      },
      targetHost
    );

    // The server exists now, so a failed channel load shows in its channel
    // list rather than failing the create
    yield* loadServerDetails(server, setServerErrorByKey);
    navigate({ screen: "server", serverRef: server }, "push");
  });

  function handleSearchServers(
    host: Host
  ): RequestEffect<readonly ServerPreview[]> {
    if (!activeAccount) return Effect.succeed([]);
    return fetchServers(getTargetHost(host, activeAccount.host));
  }

  const handleJoinServer = withJoinServerSpan(function* (
    serverRef: ServerRef,
    inviteCode?: string,
    next?: AppRoute
  ) {
    if (!activeAccount) return;
    const startPath = getAppRoutePath(getCurrentRoute());

    debugRunelink("join server start", {
      serverKey: resourceKey(serverRef),
      activeAccount,
    });

    yield* createMembership({
      user_ref: activeAccount,
      server_ref: { host: serverRef.host, id: serverRef.id },
      ...(inviteCode !== undefined && { invite_code: inviteCode }),
    });
    // The membership exists now, so a failed channel load shows in the
    // server's channel list rather than failing the join
    yield* loadServerDetails(serverRef, setServerErrorByKey);
    debugRunelink("join server finished", {
      serverKey: resourceKey(serverRef),
      activeAccount,
    });
    // Unless the user switched accounts or left the page meanwhile
    const currentAccount = authAtom.pipe(getState, getActiveAccount);
    const currentRoute = getCurrentRoute();
    if (
      currentAccount === null ||
      !sameUserRef(currentAccount, activeAccount) ||
      getAppRoutePath(currentRoute) !== startPath
    ) {
      return;
    }
    navigate(
      next ?? { screen: "server", serverRef },
      currentRoute.screen === "join" ? "replace" : "push"
    );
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
    if (route.screen === "join") {
      const { serverRef, inviteCode, next } = route;
      return (
        <JoinServerPage
          key={`${activeAccountKey}:${getAppRoutePath(route)}`}
          serverRef={serverRef}
          inviteCode={inviteCode}
          joinedServer={
            hydratedServerByKey[resourceKey(serverRef)]?.server ??
            (areMembershipsLoaded ? null : undefined)
          }
          joinedServerError={serversError}
          onBack={() => {
            backOrReplace({ screen: "home" });
          }}
          onOpenServer={() => {
            openJoinedServer(route);
          }}
          onJoinServer={() => handleJoinServer(serverRef, inviteCode, next)}
        />
      );
    }
    if (isAccountSettingsOpen) {
      return (
        <AccountSettingsPage
          key={activeAccountKey}
          account={activeAccount}
          onDone={() => {
            backOrReplace(dmsRoute);
          }}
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
              leaveGoneThread(route.serverRef, route.channelId);
            }
          }}
          onOpenRoute={handleOpenRoute}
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
                channelSettingsChannel.kind !== "category"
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
          serversError={serversError}
          members={serverSettingsMembers}
          isLoadingMembers={isLoadingServerSettingsMembers}
          membersError={serverSettingsMembersError}
          onDone={handleBackToContent}
        />
      );
    }
    if (isDmSettingsOpen && conversation?.kind === "dm") {
      return (
        <DmSettingsPage
          key={`${activeAccountKey}:${resourceKey(conversation.dmChannel)}`}
          dmChannel={conversation.dmChannel}
          name={conversation.name}
          {...openDmMembers}
          canModerateMembers={isOpenDmAdmin}
          onDone={handleBackToContent}
        />
      );
    }
    return (
      <MembersPaneLayout
        members={isWideLayout && hasMembers ? renderMemberList() : null}
        onOpenMembers={
          isConversationOpen && hasMembers ? handleOpenMembers : undefined
        }
      >
        {renderContent()}
      </MembersPaneLayout>
    );
  }

  // What is open in a server or the DMs, other than settings
  function renderContent() {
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
      route.screen === "channel" &&
      // For one render after opening another channel it's still the one before,
      // which the route's query isn't for
      sameResource(route.serverRef, serverRefOf(selectedForum)) &&
      route.channelId === selectedForum.id &&
      serversError === null
    ) {
      return (
        <ForumPane
          key={`${activeAccountKey}:${resourceKey(selectedForum)}`}
          channel={selectedForum}
          query={route.postListQuery ?? DEFAULT_POST_LIST_QUERY}
          onQueryChange={(postListQuery) => {
            // Unless the user is already leaving
            if (isSamePage(getCurrentRoute(), route)) {
              navigate({ ...route, postListQuery }, "replace");
            }
          }}
          canManage={canDeleteSelectedServer}
          activeAccount={activeAccount}
          onOpenRoute={handleOpenRoute}
          onDeselectChannel={handleDeselectChannel}
          onEditChannel={handleOpenChannelSettings}
        />
      );
    }
    if (selectedDocument) {
      return (
        <DocumentPane
          key={`${activeAccountKey}:${resourceKey(selectedDocument)}`}
          channel={selectedDocument}
          canManage={canDeleteSelectedServer}
          onDeselectChannel={handleDeselectChannel}
          onEditChannel={handleOpenChannelSettings}
          onDeleteChannel={handleDeleteChannel}
        />
      );
    }
    return (
      <MessagesPane
        conversation={conversation}
        targetMessageId={getTargetMessageId()}
        isSidebarLoading={
          !isDmView &&
          isServersLoading &&
          conversation === null &&
          // Until another server or channel may be selected instead
          (selectedServer === null ||
            (selectedServerError === null &&
              !isThreadOpen &&
              (isSelectedServerHydrating || selectedChannelId !== null)))
        }
        sidebarError={isDmView ? null : serversError}
        emptyState={getEmptyState()}
        activeAccount={activeAccount}
        canModerateMessages={canModerateSelectedMessages}
        canDeleteChannel={canDeleteSelectedServer}
        onDeselectChannel={handleDeselectChannel}
        onStartThread={handleStartThread}
        canManageThread={canManageSelectedThread}
        onOpenThreadSettings={handleOpenThreadSettings}
        onOpenDmSettings={handleOpenDmSettings}
        onOpenRoute={handleOpenRoute}
        onDeleteChannel={handleDeleteChannel}
        onEditChannel={handleOpenChannelSettings}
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
    if (
      isAccountSettingsOpen ||
      isServerSettingsOpen ||
      isChannelSettingsOpen ||
      isDmSettingsOpen
    ) {
      return "hidden";
    }
    if (route.screen === "join") return "hidden sm:flex";
    if (isConversationOpen) return "hidden sm:flex";
    return "flex w-full sm:w-auto";
  }

  if (route.screen === "authorize") {
    return (
      <div className="flex h-(--app-height) bg-background">
        <AuthorizePage search={route.search} />
      </div>
    );
  }

  return (
    <OpenDmContext value={handleOpenDm}>
      <ProfileProvider
        page={`${activeAccountKey} ${shouldShowAuthScreen} ${getAppRoutePath(route)}`}
        onEditProfile={() => {
          navigate({ screen: "account-settings" }, "push");
        }}
      >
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
              isLoading={isServersLoading && !areMembershipsLoaded}
              error={serversError ?? selectedServerError}
              isSelectedServerHydrating={isSelectedServerHydrating}
              activeHost={activeAccount?.host ?? null}
              accountRailOnly={shouldShowAuthScreen}
              isPanelHidden={shouldShowAuthScreen || route.screen === "join"}
              isDmsSelected={isDmView}
              dmsPanel={
                <DmSidebarPanel
                  memberships={dmMemberships}
                  error={dmsError}
                  onRetry={
                    dmMembershipsError === null
                      ? undefined
                      : () => {
                          void runPromise(
                            loadDmMemberships.pipe(Effect.ignore)
                          );
                        }
                  }
                  selectedDmChannelRef={openDmChannelRef}
                  onSelectDm={handleSelectDm}
                  onOpenDmSettings={handleOpenDmSettings}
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
              onOpenAccountSettings={() => {
                navigate({ screen: "account-settings" }, "push");
              }}
              onSelectServer={handleSelectServer}
              onSelectChannel={handleSelectChannel}
              onCreateServer={handleCreateServer}
              onSearchServers={handleSearchServers}
              onJoinServer={handleJoinServer}
              onOpenServerSettings={handleOpenServerSettings}
              onLeaveServer={handleLeaveServer}
              onMoveServer={moveServer}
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
              route.screen === "join" ||
              isConversationOpen ||
              isAccountSettingsOpen ||
              isServerSettingsOpen ||
              isChannelSettingsOpen
                ? "flex flex-1"
                : "hidden flex-1 sm:flex",
            ].join(" ")}
          >
            <OpenLinkContext value={handleOpenRoute}>
              <PlaceContext value={place}>{renderMainContent()}</PlaceContext>
            </OpenLinkContext>
          </main>
        </div>
      </ProfileProvider>
    </OpenDmContext>
  );
}
