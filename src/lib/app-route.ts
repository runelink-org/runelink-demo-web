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

const decodeServerRef = Schema.decodeUnknownOption(ServerRefSchema);
const decodeDmChannelRef = Schema.decodeUnknownOption(DmChannelRefSchema);
const decodeChannelId = Schema.decodeUnknownOption(ServerChannelIdSchema);
const decodeMessageId = Schema.decodeUnknownOption(MessageIdSchema);
const decodeThreadId = Schema.decodeUnknownOption(ServerThreadIdSchema);

// Channels, threads, and messages are on the server's host.
export type AppRoute =
  | { screen: "home" }
  | { screen: "auth" }
  | { screen: "server"; serverRef: ServerRef }
  | {
      screen: "channel";
      serverRef: ServerRef;
      channelId: ServerChannelId;
      messageId?: MessageId;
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
  | { screen: "server-settings"; serverRef: ServerRef }
  | { screen: "dms" }
  | { screen: "dm"; dmChannelRef: DmChannelRef; messageId?: MessageId }
  | { screen: "dm-members"; dmChannelRef: DmChannelRef };

/** A route that opens a conversation, which can link to its messages. */
export type ConversationRoute = Extract<
  AppRoute,
  { screen: "channel" | "thread" | "dm" }
>;

export function isDmRoute(route: AppRoute): boolean {
  return (
    route.screen === "dms" ||
    route.screen === "dm" ||
    route.screen === "dm-members"
  );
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

// Pushed entries record the path of the entry before them. Replacing an entry
// keeps it, since the entry before is the same.
const isAppHistoryState = Schema.is(
  Schema.Struct({ previousPath: Schema.String })
);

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

function withMessage(path: string, messageId: MessageId | undefined): string {
  return messageId != null && messageId !== ""
    ? `${path}?${new URLSearchParams({ message: messageId })}`
    : path;
}

function getChannelScreen(suffix: string | undefined) {
  if (suffix === "/settings") return "channel-settings";
  if (suffix === "/members") return "channel-members";
  return "channel";
}

export function parseAppRoute(pathname: string, search = ""): AppRoute | null {
  if (pathname === "/" || pathname === "") {
    return { screen: "home" };
  }

  if (pathname === "/auth" || pathname === "/auth/") {
    return { screen: "auth" };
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
    /^\/servers\/([^/]+)\/([^/]+)\/channels\/([^/]+)(\/(?:members|settings))?\/?$/u.exec(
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
    const messageId = parseMessageId(search);
    return screen === "channel" && Option.isSome(messageId)
      ? { screen, serverRef, channelId, messageId: messageId.value }
      : { screen, serverRef, channelId };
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

  if (pathname === "/dms" || pathname === "/dms/") {
    return { screen: "dms" };
  }

  const dmMatch = /^\/dms\/([^/]+)\/([^/]+)(\/members)?\/?$/u.exec(pathname);
  if (dmMatch) {
    const dmChannelRef = parseDmChannelRef(dmMatch[1] ?? "", dmMatch[2] ?? "");
    if (dmChannelRef === null) return null;
    if (dmMatch[3] !== undefined) {
      return { screen: "dm-members", dmChannelRef };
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
    case "server": {
      return serverPath(route.serverRef);
    }
    case "channel": {
      return withMessage(
        `${serverPath(route.serverRef)}/channels/${route.channelId}`,
        messageId ?? route.messageId
      );
    }
    case "channel-settings": {
      return `${serverPath(route.serverRef)}/channels/${route.channelId}/settings`;
    }
    case "channel-members": {
      return `${serverPath(route.serverRef)}/channels/${route.channelId}/members`;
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
  }
}

/**
 * Whether the entry before the one with this history state is a page in the
 * app, other than the account screen, which back buttons never return to.
 */
export function canGoBackInApp(state: unknown): boolean {
  if (!isAppHistoryState(state)) return false;
  const previousRoute = parseAppRoute(state.previousPath);
  return previousRoute !== null && previousRoute.screen !== "auth";
}

export function writeAppRoute(route: AppRoute, mode: "push" | "replace"): void {
  const path = getAppRoutePath(route);
  if (mode === "push") {
    window.history.pushState(
      { previousPath: window.location.pathname },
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
