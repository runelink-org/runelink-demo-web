import { resourceKey } from "@runelink/sdk";
import type {
  ResourceKey,
  ServerChannelId,
  ServerId,
  ServerRef,
  ServerWithChannels,
} from "@runelink/sdk";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  canGoBackInApp,
  getAppRoutePath,
  getContentRoute,
  historyIndex,
  isSamePage,
  isServerRoute,
  parseAppRoute,
  previousRouteOf,
  threadOriginRoute,
  writeAppRoute,
} from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import { firstTextChannel } from "@/lib/channel-tree";
import { getState } from "@/lib/atom-registry";
import { sameResource } from "@/lib/runelink-store-utils";
import {
  navigationAtom,
  selectChannel,
  selectDmChannel,
  selectServer,
} from "@/lib/navigation-store";

type NavigationSelection = {
  serverRef: ServerRef | null;
  channelId: ServerChannelId | null;
};

// The selected server, or another one if it is gone, with its saved channel.
// Saved channel IDs are per server, and are on the host of their server.
export function getFallbackSelection(
  servers: readonly ServerWithChannels[],
  selectedServerRef: ServerRef | null,
  savedChannelIds: Record<ResourceKey<ServerId>, ServerChannelId | null>
): NavigationSelection {
  // Fall back to a server whose channels loaded, rather than one on an
  // unreachable host
  const nextServer =
    servers.find(({ server }) => sameResource(server, selectedServerRef)) ??
    servers.find((server) => server.channels.length > 0) ??
    servers[0];
  if (nextServer == null) return { serverRef: null, channelId: null };

  const serverRef = { host: nextServer.server.host, id: nextServer.server.id };
  const channelId = savedChannelIds[resourceKey(serverRef)] ?? null;
  if (channelId == null) {
    return { serverRef, channelId: null };
  }

  const selectedChannel = nextServer.channels.find(
    (channel) => channel.id === channelId && channel.kind !== "category"
  );
  const nextChannel = selectedChannel ?? firstTextChannel(nextServer.channels);
  return { serverRef, channelId: nextChannel?.id ?? null };
}

// Asks before the user leaves the route, as a page with unsaved changes does,
// calling `leave` if they agree
type LeaveGuard = (leave: () => void) => void;
let leaveGuard: LeaveGuard | null = null;
// Lets the next navigation the guard would ask about leave without asking,
// once the user agreed to
let isLeaveAllowed = false;

// The guard to ask before leaving the route, if any, using up an allowance
function guardOfLeaving(): LeaveGuard | null {
  if (!isLeaveAllowed) return leaveGuard;
  isLeaveAllowed = false;
  return null;
}

/**
 * Asks with `guard`, while it is given, before the user goes to another
 * route, and has the browser ask before they leave the app. Navigation that
 * the app replaces the route with, such as when the page's server is gone,
 * doesn't ask.
 */
export function useLeaveGuard(guard: LeaveGuard | null): void {
  useEffect(() => {
    if (guard === null) return undefined;
    leaveGuard = guard;
    // Not once the user agreed to leave, as when going back loads the page
    const askBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leaveGuard === guard && !isLeaveAllowed) event.preventDefault();
    };
    // Nor does it last into the page coming back from the back/forward cache
    const endAllowance = () => {
      if (leaveGuard === guard) isLeaveAllowed = false;
    };
    window.addEventListener("beforeunload", askBeforeUnload);
    window.addEventListener("pagehide", endAllowance);
    return () => {
      window.removeEventListener("beforeunload", askBeforeUnload);
      window.removeEventListener("pagehide", endAllowance);
      if (leaveGuard === guard) {
        leaveGuard = null;
        // Ending one that a navigation without asking didn't use
        isLeaveAllowed = false;
      }
    };
  }, [guard]);
}

/** Navigates with `leave` without asking, as once the user agreed to. */
export function leaveWithoutAsking(leave: () => void): void {
  isLeaveAllowed = leaveGuard !== null;
  leave();
}

/** Navigates with `leave`, once the user agrees to if the page asks. */
export function confirmLeaving(leave: () => void): void {
  if (leaveGuard === null) {
    leave();
  } else {
    leaveGuard(() => {
      leaveWithoutAsking(leave);
    });
  }
}

export function useAppNavigation() {
  const [initialLocation] = useState(() => {
    const parsedRoute = parseAppRoute(
      window.location.pathname,
      window.location.search
    );
    const initialRoute: AppRoute = parsedRoute ?? { screen: "home" };
    return {
      route: initialRoute,
      pathWasValid: parsedRoute !== null,
    };
  });
  const [route, setRoute] = useState<AppRoute>(initialLocation.route);
  const routeRef = useRef(route);
  // The history position of the route, to undo a move away from it
  const indexRef = useRef(historyIndex(window.history.state));
  const previousRouteRef = useRef(route);
  // The servers last reconciled with, to tell one the user left from one they
  // aren't in
  const reconciledServersRef = useRef<readonly ServerWithChannels[]>([]);

  const navigate = useCallback(
    (nextRoute: AppRoute, mode: "push" | "replace") => {
      const nextMode = isSamePage(nextRoute, routeRef.current)
        ? "replace"
        : mode;
      const go = () => {
        writeAppRoute(nextRoute, nextMode);
        routeRef.current = nextRoute;
        indexRef.current = historyIndex(window.history.state);
        setRoute(nextRoute);
      };
      const guard = nextMode === "push" ? guardOfLeaving() : null;
      if (guard === null) {
        go();
      } else {
        guard(go);
      }
    },
    []
  );

  const getCurrentRoute = useCallback(() => routeRef.current, []);

  const backOrReplace = useCallback(
    (fallbackRoute: AppRoute) => {
      if (canGoBackInApp(window.history.state)) {
        window.history.back();
        return;
      }
      navigate(fallbackRoute, "replace");
    },
    [navigate]
  );

  // Leaves a thread that is gone for its channel, with a forum's list as it was
  // when the thread was opened from it
  const leaveGoneThread = useCallback(
    (serverRef: ServerRef, channelId: ServerChannelId) => {
      const state: unknown = window.history.state;
      const nextRoute =
        threadOriginRoute(serverRef, channelId, state) ??
        getContentRoute(serverRef, channelId);
      const previousRoute = previousRouteOf(state);
      if (previousRoute === null || !isSamePage(previousRoute, nextRoute)) {
        navigate(nextRoute, "replace");
        return;
      }
      // Rather than having the channel there twice. The route is already left,
      // as going back takes a moment, in which it could be left again.
      routeRef.current = previousRoute;
      window.history.back();
    },
    [navigate]
  );

  // A link into a server the user isn't in leads there once they join
  const offerToJoin = useCallback(
    (servers: readonly ServerWithChannels[]) => {
      const currentRoute = routeRef.current;
      if (
        !isServerRoute(currentRoute) ||
        [...servers, ...reconciledServersRef.current].some(({ server }) =>
          sameResource(server, currentRoute.serverRef)
        )
      ) {
        return;
      }
      const { screen, serverRef } = currentRoute;
      navigate(
        {
          screen: "join",
          serverRef,
          ...(screen !== "server" && { next: currentRoute }),
        },
        "replace"
      );
    },
    [navigate]
  );

  const reconcileServers = useCallback(
    (servers: readonly ServerWithChannels[]) => {
      offerToJoin(servers);
      reconciledServersRef.current = servers;
      const navigationState = getState(navigationAtom);
      const { selectedServerRef } = navigationState;
      const savedChannelIds = navigationState.selectedChannelIdByServerKey;
      const nextSelection = getFallbackSelection(
        servers,
        selectedServerRef,
        savedChannelIds
      );

      if (!sameResource(nextSelection.serverRef, selectedServerRef)) {
        selectServer(nextSelection.serverRef);
      }
      if (
        nextSelection.serverRef != null &&
        (navigationState.selectedChannelIdByServerKey[
          resourceKey(nextSelection.serverRef)
        ] ?? null) !== nextSelection.channelId
      ) {
        selectChannel(nextSelection.serverRef, nextSelection.channelId);
      }

      const currentRoute = routeRef.current;
      // Other routes don't depend on servers
      if (!isServerRoute(currentRoute)) return;
      const isValidChannelRoute =
        currentRoute.screen === "channel" &&
        sameResource(currentRoute.serverRef, nextSelection.serverRef) &&
        currentRoute.channelId === nextSelection.channelId;
      const isValidSettingsRoute =
        (currentRoute.screen === "server-settings" &&
          servers.some(({ server }) =>
            sameResource(server, currentRoute.serverRef)
          )) ||
        (currentRoute.screen === "channel-settings" &&
          servers.some(
            ({ server, channels }) =>
              sameResource(server, currentRoute.serverRef) &&
              channels.some((channel) => channel.id === currentRoute.channelId)
          ));
      // Threads are checked as they open
      const isValidChannelSubroute =
        (currentRoute.screen === "channel-members" ||
          currentRoute.screen === "new-post" ||
          currentRoute.screen === "thread" ||
          currentRoute.screen === "thread-settings") &&
        sameResource(currentRoute.serverRef, nextSelection.serverRef) &&
        currentRoute.channelId === nextSelection.channelId;
      if (
        !isValidChannelRoute &&
        !isValidSettingsRoute &&
        !isValidChannelSubroute
      ) {
        navigate(
          getContentRoute(nextSelection.serverRef, nextSelection.channelId),
          "replace"
        );
      }
    },
    [navigate, offerToJoin]
  );

  useEffect(() => {
    if (!initialLocation.pathWasValid) {
      writeAppRoute({ screen: "home" }, "replace");
    }

    function handlePopState() {
      const index = historyIndex(window.history.state);
      const parsedRoute = parseAppRoute(
        window.location.pathname,
        window.location.search
      );
      const nextRoute: AppRoute = parsedRoute ?? { screen: "home" };
      const isSamePath =
        getAppRoutePath(nextRoute) === getAppRoutePath(routeRef.current);
      // Back where the route is, as after undoing a move away
      if (index === indexRef.current && isSamePath) return;
      const isLeaving = index !== indexRef.current && !isSamePath;
      const guard = isLeaving ? guardOfLeaving() : null;
      if (guard !== null) {
        // Back where the user was, and then on again if they agree to leave
        window.history.go(indexRef.current - index);
        guard(() => {
          leaveWithoutAsking(() => {
            // From where the user is then, as they may have moved meanwhile
            window.history.go(index - indexRef.current);
          });
        });
        return;
      }
      if (!parsedRoute) {
        writeAppRoute(nextRoute, "replace");
      }
      routeRef.current = nextRoute;
      indexRef.current = index;
      setRoute(nextRoute);
    }

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [initialLocation.pathWasValid]);

  // The app opens on the DMs
  useEffect(() => {
    if (route.screen === "home") navigate({ screen: "dms" }, "replace");
  }, [navigate, route]);

  useLayoutEffect(() => {
    const previousRoute = previousRouteRef.current;
    previousRouteRef.current = route;
    switch (route.screen) {
      case "home": {
        selectServer(null);
        break;
      }
      case "server": {
        selectChannel(route.serverRef, null);
        break;
      }
      case "channel":
      case "channel-members":
      case "new-post":
      case "thread":
      case "thread-settings": {
        selectChannel(route.serverRef, route.channelId);
        break;
      }
      case "channel-settings":
      case "server-settings": {
        selectServer(route.serverRef);
        break;
      }
      case "dms": {
        // Only closing a DM forgets it, as the DMs also open on their list
        // while they refresh
        if ("dmChannelRef" in previousRoute) {
          selectDmChannel(null);
        }
        break;
      }
      case "dm":
      case "dm-members":
      case "dm-settings": {
        selectDmChannel(route.dmChannelRef);
        break;
      }
      case "auth":
      case "join":
      case "account-settings":
      case "authorize": {
        break;
      }
    }
  }, [route]);

  return {
    route,
    navigate,
    getCurrentRoute,
    backOrReplace,
    leaveGoneThread,
    offerToJoin,
    reconcileServers,
  };
}
