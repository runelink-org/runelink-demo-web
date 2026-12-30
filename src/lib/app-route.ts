import {
  DmChannelRefSchema,
  MessageIdSchema,
  ServerChannelIdSchema,
  ServerRefSchema,
  ServerThreadIdSchema,
} from "@runelink/sdk";
import type {
  DmChannelRef,
  MessageId,
  ServerChannelId,
  ServerRef,
  ServerThreadId,
} from "@runelink/sdk";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parseUrl } from "./message-links";
import { parsePostListQuery, postListParams } from "./post-list-query";
import type { PostListQuery } from "./post-list-query";

const decodeServerRef = Schema.decodeUnknownOption(ServerRefSchema);
const decodeDmChannelRef = Schema.decodeUnknownOption(DmChannelRefSchema);
const decodeChannelId = Schema.decodeUnknownOption(ServerChannelIdSchema);
const decodeMessageId = Schema.decodeUnknownOption(MessageIdSchema);
const decodeThreadId = Schema.decodeUnknownOption(ServerThreadIdSchema);

/**
 * A page of a server, which only its members can open. Channels, threads, and
 * messages are on the server's host.
 */
export type ServerRoute =
  | { screen: "server"; serverRef: ServerRef }
  | {
      screen: "channel";
      serverRef: ServerRef;
      channelId: ServerChannelId;
      messageId?: MessageId;
      // Of a forum, unless it's the default
      postListQuery?: PostListQuery;
    }
  | {
      screen: "channel-settings";
      serverRef: ServerRef;
      channelId: ServerChannelId;
    }
  | {
      screen: "channel-members";
      serverRef: ServerRef;
      channelId: ServerChannelId;
    }
  | {
      // Creating a post in a forum
      screen: "new-post";
      serverRef: ServerRef;
      channelId: ServerChannelId;
    }
  | {
      screen: "thread";
      serverRef: ServerRef;
      channelId: ServerChannelId;
      threadId: ServerThreadId;
      messageId?: MessageId;
    }
  | {
      screen: "thread-settings";
      serverRef: ServerRef;
      channelId: ServerChannelId;
      threadId: ServerThreadId;
    }
  | { screen: "server-settings"; serverRef: ServerRef };

export type AppRoute =
  | { screen: "home" }
  | { screen: "auth" }
  | { screen: "account-settings" }
  // Where hosts send the users of apps that ask to be connected
  | { screen: "authorize"; search: string }
  | ServerRoute
  | {
      screen: "join";
      serverRef: ServerRef;
      inviteCode?: string;
      // The page to open once they are in the server
      next?: ServerRoute;
    }
  | { screen: "dms" }
  | { screen: "dm"; dmChannelRef: DmChannelRef; messageId?: MessageId }
  | { screen: "dm-members"; dmChannelRef: DmChannelRef }
  | { screen: "dm-settings"; dmChannelRef: DmChannelRef };

/** A route that opens a conversation, which can link to its messages. */
export type ConversationRoute = Extract<
  AppRoute,
  { screen: "channel" | "thread" | "dm" }
>;

export function isServerRoute(route: AppRoute): route is ServerRoute {
  return "serverRef" in route && route.screen !== "join";
}

export function isDmRoute(route: AppRoute): boolean {
  return route.screen === "dms" || "dmChannelRef" in route;
}

export function getContentRoute(
  serverRef: ServerRef | null,
  channelId: ServerChannelId | null
): AppRoute {
  if (serverRef == null) return { screen: "home" };
  if (channelId == null) {
    return { screen: "server", serverRef };
  }
  return { screen: "channel", serverRef, channelId };
}

// Pushed entries record the path of the entry before them, and of the page
// before theirs if another entry of their page is between, such as for a jump
// to a message, or of another thread in its channel. Replacing an entry keeps
// them, since the entries before are the same.
const AppHistoryStateSchema = Schema.Struct({
  previousPath: Schema.String,
  originPath: Schema.optional(Schema.String),
  // One more than that of the entry it was pushed over
  index: Schema.optional(Schema.Int),
});
type AppHistoryState = typeof AppHistoryStateSchema.Type;
const isAppHistoryState = Schema.is(AppHistoryStateSchema);

const decodePathSegment = Option.liftThrowable(decodeURIComponent);

function parseChannelId(value: string): ServerChannelId | null {
  return decodePathSegment(value).pipe(
    Option.flatMap(decodeChannelId),
    Option.getOrNull
  );
}

function parseThreadId(value: string): ServerThreadId | null {
  return decodePathSegment(value).pipe(
    Option.flatMap(decodeThreadId),
    Option.getOrNull
  );
}

// Path segments are never empty, so neither is the host.
function parseServerRef(host: string, id: string): ServerRef | null {
  return Option.all({
    host: decodePathSegment(host),
    id: decodePathSegment(id),
  }).pipe(Option.flatMap(decodeServerRef), Option.getOrNull);
}

function parseDmChannelRef(host: string, id: string): DmChannelRef | null {
  return Option.all({
    host: decodePathSegment(host),
    id: decodePathSegment(id),
  }).pipe(Option.flatMap(decodeDmChannelRef), Option.getOrNull);
}

function parseMessageId(search: string): Option.Option<MessageId> {
  return decodeMessageId(new URLSearchParams(search).get("message"));
}

function serverPath(serverRef: ServerRef): string {
  return `/servers/${encodeURIComponent(serverRef.host)}/${serverRef.id}`;
}

function dmChannelPath(dmChannelRef: DmChannelRef): string {
  return `/dms/${encodeURIComponent(dmChannelRef.host)}/${dmChannelRef.id}`;
}

function withMessage(
  path: string,
  messageId: MessageId | undefined,
  otherParams: Record<string, string> = {}
): string {
  const params = new URLSearchParams({
    ...(messageId != null && messageId !== "" && { message: messageId }),
    ...otherParams,
  });
  return params.size === 0 ? path : `${path}?${params}`;
}

// A page of the server by its path beneath the server's, so that a join link
// can't lead anywhere else
function parseNextRoute(
  serverRef: ServerRef,
  next: string | null
): ServerRoute | null {
  if (next === null) return null;
  const route = parseAppPath(`${serverPath(serverRef)}${next}`);
  return route !== null && isServerRoute(route) ? route : null;
}

function getChannelScreen(suffix: string | undefined) {
  if (suffix === "/settings") return "channel-settings";
  if (suffix === "/members") return "channel-members";
  if (suffix === "/posts/new") return "new-post";
  return "channel";
}

export function parseAppRoute(pathname: string, search = ""): AppRoute | null {
  if (pathname === "/" || pathname === "") {
    return { screen: "home" };
  }

  if (pathname === "/auth" || pathname === "/auth/") {
    return { screen: "auth" };
  }

  if (pathname === "/settings" || pathname === "/settings/") {
    return { screen: "account-settings" };
  }

  if (pathname === "/authorize" || pathname === "/authorize/") {
    return { screen: "authorize", search };
  }

  const threadMatch =
    /^\/servers\/([^/]+)\/([^/]+)\/channels\/([^/]+)\/threads\/([^/]+)(\/settings)?\/?$/u.exec(
      pathname
    );
  if (threadMatch) {
    const serverRef = parseServerRef(
      threadMatch[1] ?? "",
      threadMatch[2] ?? ""
    );
    const channelId = parseChannelId(threadMatch[3] ?? "");
    const threadId = parseThreadId(threadMatch[4] ?? "");
    if (serverRef === null || channelId === null || threadId === null) {
      return null;
    }
    if (threadMatch[5] !== undefined) {
      return { screen: "thread-settings", serverRef, channelId, threadId };
    }
    const messageId = parseMessageId(search);
    return Option.isSome(messageId)
      ? {
          screen: "thread",
          serverRef,
          channelId,
          threadId,
          messageId: messageId.value,
        }
      : { screen: "thread", serverRef, channelId, threadId };
  }

  const channelMatch =
    /^\/servers\/([^/]+)\/([^/]+)\/channels\/([^/]+)(\/(?:members|settings|posts\/new))?\/?$/u.exec(
      pathname
    );
  if (channelMatch) {
    const serverRef = parseServerRef(
      channelMatch[1] ?? "",
      channelMatch[2] ?? ""
    );
    const channelId = parseChannelId(channelMatch[3] ?? "");
    const screen = getChannelScreen(channelMatch[4]);
    if (serverRef === null || channelId === null) return null;
    if (screen !== "channel") return { screen, serverRef, channelId };
    const messageId = parseMessageId(search);
    const postListQuery = parsePostListQuery(search);
    return {
      screen,
      serverRef,
      channelId,
      ...(Option.isSome(messageId) && { messageId: messageId.value }),
      ...(postListQuery !== null && { postListQuery }),
    };
  }

  const settingsMatch = /^\/servers\/([^/]+)\/([^/]+)\/settings\/?$/u.exec(
    pathname
  );
  if (settingsMatch) {
    const serverRef = parseServerRef(
      settingsMatch[1] ?? "",
      settingsMatch[2] ?? ""
    );
    return serverRef === null ? null : { screen: "server-settings", serverRef };
  }

  const joinMatch = /^\/servers\/([^/]+)\/([^/]+)\/join\/?$/u.exec(pathname);
  if (joinMatch) {
    const serverRef = parseServerRef(joinMatch[1] ?? "", joinMatch[2] ?? "");
    if (serverRef === null) return null;
    const params = new URLSearchParams(search);
    const inviteCode = params.get("invite");
    const next = parseNextRoute(serverRef, params.get("next"));
    return {
      screen: "join",
      serverRef,
      ...(inviteCode !== null && inviteCode !== "" && { inviteCode }),
      ...(next !== null && { next }),
    };
  }

  if (pathname === "/dms" || pathname === "/dms/") {
    return { screen: "dms" };
  }

  const dmMatch = /^\/dms\/([^/]+)\/([^/]+)(\/(?:members|settings))?\/?$/u.exec(
    pathname
  );
  if (dmMatch) {
    const dmChannelRef = parseDmChannelRef(dmMatch[1] ?? "", dmMatch[2] ?? "");
    if (dmChannelRef === null) return null;
    if (dmMatch[3] !== undefined) {
      return {
        screen: dmMatch[3] === "/settings" ? "dm-settings" : "dm-members",
        dmChannelRef,
      };
    }
    const messageId = parseMessageId(search);
    return Option.isSome(messageId)
      ? { screen: "dm", dmChannelRef, messageId: messageId.value }
      : { screen: "dm", dmChannelRef };
  }

  const serverMatch = /^\/servers\/([^/]+)\/([^/]+)\/?$/u.exec(pathname);
  if (serverMatch) {
    const serverRef = parseServerRef(
      serverMatch[1] ?? "",
      serverMatch[2] ?? ""
    );
    return serverRef === null ? null : { screen: "server", serverRef };
  }

  return null;
}

// A path with its search, as `getAppRoutePath` returns it
function parseAppPath(path: string): AppRoute | null {
  const [pathname = "", ...search] = path.split("?");
  return parseAppRoute(pathname, search.join("?"));
}

export function getAppRoutePath(
  route: AppRoute,
  messageId?: MessageId
): string {
  switch (route.screen) {
    case "home": {
      return "/";
    }
    case "auth": {
      return "/auth";
    }
    case "account-settings": {
      return "/settings";
    }
    case "authorize": {
      return `/authorize${route.search}`;
    }
    case "server": {
      return serverPath(route.serverRef);
    }
    case "channel": {
      return withMessage(
        `${serverPath(route.serverRef)}/channels/${route.channelId}`,
        messageId ?? route.messageId,
        route.postListQuery && postListParams(route.postListQuery)
      );
    }
    case "channel-settings": {
      return `${serverPath(route.serverRef)}/channels/${route.channelId}/settings`;
    }
    case "channel-members": {
      return `${serverPath(route.serverRef)}/channels/${route.channelId}/members`;
    }
    case "new-post": {
      return `${serverPath(route.serverRef)}/channels/${route.channelId}/posts/new`;
    }
    case "thread": {
      return withMessage(
        `${serverPath(route.serverRef)}/channels/${route.channelId}/threads/${route.threadId}`,
        messageId ?? route.messageId
      );
    }
    case "thread-settings": {
      return `${serverPath(route.serverRef)}/channels/${route.channelId}/threads/${route.threadId}/settings`;
    }
    case "server-settings": {
      return `${serverPath(route.serverRef)}/settings`;
    }
    case "join": {
      const basePath = serverPath(route.serverRef);
      const params = new URLSearchParams({
        ...(route.inviteCode !== undefined && { invite: route.inviteCode }),
        ...(route.next !== undefined && {
          next: getAppRoutePath(route.next).slice(basePath.length),
        }),
      });
      const search = params.toString();
      return search === "" ? `${basePath}/join` : `${basePath}/join?${search}`;
    }
    case "dms": {
      return "/dms";
    }
    case "dm": {
      return withMessage(
        dmChannelPath(route.dmChannelRef),
        messageId ?? route.messageId
      );
    }
    case "dm-members": {
      return `${dmChannelPath(route.dmChannelRef)}/members`;
    }
    case "dm-settings": {
      return `${dmChannelPath(route.dmChannelRef)}/settings`;
    }
  }
}

function pathWithoutPostList(route: AppRoute): string {
  if (route.screen !== "channel") return getAppRoutePath(route);
  const { postListQuery: _, ...page } = route;
  return getAppRoutePath(page);
}

/**
 * Whether routes only differ in how a forum's list is sorted and filtered,
 * which share a history entry.
 */
export function isSamePage(a: AppRoute, b: AppRoute): boolean {
  return pathWithoutPostList(a) === pathWithoutPostList(b);
}

// Links to the public instance open in the app wherever it runs
const PUBLIC_APP_HOST = "app.runelink.chat";

/**
 * The page a URL leads to in the app, if it's on the host the app runs on or
 * the public instance. Pages for logging in only open on their own.
 */
export function parseAppLink(href: string): AppRoute | null {
  const url = Option.getOrNull(parseUrl(href));
  if (
    url === null ||
    (url.host !== PUBLIC_APP_HOST && url.host !== window.location.host)
  ) {
    return null;
  }
  const route = parseAppRoute(url.pathname, url.search);
  return route?.screen === "auth" || route?.screen === "authorize"
    ? null
    : route;
}

/** A link to join a server, which takes an invite's code if it's private. */
export function inviteLink(serverRef: ServerRef, inviteCode?: string): string {
  const path = getAppRoutePath({
    screen: "join",
    serverRef,
    ...(inviteCode !== undefined && { inviteCode }),
  });
  return new URL(path, window.location.origin).href;
}

/**
 * Whether the entry before the one with this history state is a page in the
 * app, other than the account screen, which back buttons never return to.
 */
export function canGoBackInApp(state: unknown): boolean {
  const previousRoute = previousRouteOf(state);
  return previousRoute !== null && previousRoute.screen !== "auth";
}

/** The page of the entry before the one with this history state, if known. */
export function previousRouteOf(state: unknown): AppRoute | null {
  return isAppHistoryState(state) ? parseAppPath(state.previousPath) : null;
}

/**
 * Where an entry is among those the app pushed. Only differences between
 * entries the page moves between without loading again are used, so an entry
 * without one, such as one the page first loaded on, counts as 0.
 */
export function historyIndex(state: unknown): number {
  return (isAppHistoryState(state) ? state.index : undefined) ?? 0;
}

// Whether both are of the same page, or of threads in the same channel
function hasSameOrigin(path: string, nextPath: string): boolean {
  const [pathname = ""] = path.split("?");
  const [nextPathname = ""] = nextPath.split("?");
  const threadsPath = /^.+\/threads\//u.exec(pathname)?.[0];
  return (
    nextPathname === pathname ||
    (threadsPath !== undefined && nextPathname.startsWith(threadsPath))
  );
}

/** The history state of an entry for `nextPath` pushed over the current one. */
export function pushedHistoryState(
  currentState: unknown,
  currentPath: string,
  nextPath: string
): AppHistoryState {
  const originPath =
    hasSameOrigin(currentPath, nextPath) && isAppHistoryState(currentState)
      ? (currentState.originPath ?? currentState.previousPath)
      : undefined;
  return {
    previousPath: currentPath,
    ...(originPath !== undefined && { originPath }),
    index: historyIndex(currentState) + 1,
  };
}

/**
 * A thread's parent channel as it was when the thread was opened from it, with
 * how a forum's list was sorted and filtered, or null if it wasn't.
 */
export function threadOriginRoute(
  serverRef: ServerRef,
  channelId: ServerChannelId,
  state: unknown
): Extract<AppRoute, { screen: "channel" }> | null {
  const route = isAppHistoryState(state)
    ? parseAppPath(state.originPath ?? state.previousPath)
    : null;
  if (
    route?.screen !== "channel" ||
    route.serverRef.host !== serverRef.host ||
    route.serverRef.id !== serverRef.id ||
    route.channelId !== channelId
  ) {
    return null;
  }
  // Not back to a message
  const { messageId: _, ...channelRoute } = route;
  return channelRoute;
}

/**
 * Where a thread's back button on narrow layouts goes: to its parent channel
 * if the thread was opened from it, or else to its server's channel list.
 */
export function threadBackRoute(
  serverRef: ServerRef,
  channelId: ServerChannelId,
  state: unknown
): AppRoute {
  return (
    threadOriginRoute(serverRef, channelId, state) ?? {
      screen: "server",
      serverRef,
    }
  );
}

export function writeAppRoute(route: AppRoute, mode: "push" | "replace"): void {
  const path = getAppRoutePath(route);
  if (mode === "push") {
    window.history.pushState(
      pushedHistoryState(
        window.history.state,
        window.location.pathname + window.location.search,
        path
      ),
      "",
      path
    );
    return;
  }

  const state: unknown = window.history.state;
  window.history.replaceState(
    isAppHistoryState(state) ? state : null,
    "",
    path
  );
}
