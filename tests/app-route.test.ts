import assert from "node:assert/strict";
import { it, vi } from "@effect/vitest";
import {
  canGoBackInApp,
  historyIndex,
  isSamePage,
  pushedHistoryState,
  threadBackRoute,
  getAppRoutePath,
  parseAppLink,
  parseAppRoute,
} from "../src/lib/app-route.ts";
import { DEFAULT_POST_LIST_QUERY } from "../src/lib/post-list-query.ts";
import { parseAppAuthorization } from "../src/lib/app-authorization.ts";
import * as fixtures from "./fixtures.ts";

const serverRef = fixtures.serverRef({
  host: "localhost:7001",
  id: fixtures.uuid(1),
});
const channelId = fixtures.serverChannelId(fixtures.uuid(2));
const messageId = fixtures.messageId(fixtures.uuid(3));
const serverPath = `/servers/${encodeURIComponent(serverRef.host)}/${serverRef.id}`;

it("message links round-trip through the channel URL", () => {
  const route = { screen: "channel" as const, serverRef, channelId, messageId };
  const url = new URL(getAppRoutePath(route), "https://app.runelink.chat");
  assert.equal(url.search, `?message=${messageId}`);
  assert.equal(
    getAppRoutePath(
      { screen: "channel" as const, serverRef, channelId },
      messageId
    ),
    `${url.pathname}${url.search}`
  );
  assert.deepEqual(parseAppRoute(url.pathname, url.search), route);
  assert.deepEqual(
    parseAppRoute(url.pathname, `?other=value&message=${messageId}`),
    route
  );
});

it("a forum's list round-trips through the channel URL, without defaults", () => {
  const route = { screen: "channel" as const, serverRef, channelId };
  const query = {
    ...DEFAULT_POST_LIST_QUERY,
    status: "closed" as const,
    title: "a+b & c?",
    creator: "@localhost:7001",
    isCreatorExact: true,
    isUnreadFirst: false,
  };
  const path = getAppRoutePath({ ...route, postListQuery: query });
  const url = new URL(path, "https://app.runelink.chat");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    status: "closed",
    unread_first: "false",
    title: "a+b & c?",
    creator: "@localhost:7001",
    creator_exact: "true",
  });
  assert.deepEqual(parseAppRoute(url.pathname, url.search), {
    ...route,
    postListQuery: query,
  });
  assert.equal(
    getAppRoutePath({ ...route, postListQuery: DEFAULT_POST_LIST_QUERY }),
    url.pathname
  );
  assert.ok(isSamePage(route, { ...route, postListQuery: query }));
  // An exact match needs a creator
  assert.deepEqual(parseAppRoute(url.pathname, "?creator_exact=true"), route);
  // Invalid parameters are the default, without affecting the others
  assert.deepEqual(parseAppRoute(url.pathname, "?status=x&sort=x"), route);
  assert.deepEqual(parseAppRoute(url.pathname, "?status=all&sort=x"), {
    ...route,
    postListQuery: { ...DEFAULT_POST_LIST_QUERY, status: "all" },
  });
});

it("invalid message targets leave the channel accessible", () => {
  const path = `${serverPath}/channels/${channelId}`;
  const route = { screen: "channel" as const, serverRef, channelId };
  for (const search of [
    "",
    "?message=",
    "?message=invalid",
    "?message=%E0%A4%A",
  ]) {
    assert.deepEqual(parseAppRoute(path, search), route);
  }
  assert.deepEqual(parseAppRoute(`${path}/settings`, `?message=${messageId}`), {
    screen: "channel-settings" as const,
    serverRef,
    channelId,
  });
});

it("routes name the server's host", () => {
  for (const route of [
    { screen: "server" as const, serverRef },
    { screen: "server-settings" as const, serverRef },
    { screen: "channel-settings" as const, serverRef, channelId },
    { screen: "channel-members" as const, serverRef, channelId },
    { screen: "new-post" as const, serverRef, channelId },
  ]) {
    const path = getAppRoutePath(route);
    assert.ok(path.startsWith(serverPath), path);
    assert.deepEqual(parseAppRoute(path), route);
    assert.deepEqual(parseAppRoute(`${path}/`), route);
  }
  // The same ID on another host is another server
  assert.notDeepEqual(
    parseAppRoute(`/servers/localhost/${serverRef.id}`),
    parseAppRoute(serverPath)
  );
});

it("join links round-trip with and without an invite", () => {
  for (const route of [
    { screen: "join" as const, serverRef },
    { screen: "join" as const, serverRef, inviteCode: "a+b/c=&d" },
    {
      screen: "join" as const,
      serverRef,
      inviteCode: "a",
      next: { screen: "channel" as const, serverRef, channelId, messageId },
    },
    {
      screen: "join" as const,
      serverRef,
      next: { screen: "server-settings" as const, serverRef },
    },
  ]) {
    const url = new URL(getAppRoutePath(route), "https://app.runelink.chat");
    assert.equal(url.pathname, `${serverPath}/join`);
    assert.deepEqual(parseAppRoute(url.pathname, url.search), route);
  }
  assert.deepEqual(parseAppRoute(`${serverPath}/join`, "?invite="), {
    screen: "join" as const,
    serverRef,
  });
});

it("join links only lead on to pages of their server", () => {
  for (const next of [
    "/join",
    `/../../localhost/${serverRef.id}`,
    "https://example.com",
    "/channels/invalid",
  ]) {
    assert.deepEqual(
      parseAppRoute(`${serverPath}/join`, `?${new URLSearchParams({ next })}`),
      { screen: "join" as const, serverRef },
      next
    );
  }
});

it("IPv6 hosts round-trip through routes", () => {
  const route = {
    screen: "channel" as const,
    serverRef: { host: fixtures.host("[::1]:7001"), id: serverRef.id },
    channelId,
  };
  const url = new URL(getAppRoutePath(route), "https://app.runelink.chat");
  assert.deepEqual(parseAppRoute(url.pathname, url.search), route);
});

it("routes reject missing hosts, malformed IDs, and unknown nested pages", () => {
  for (const path of [
    `/servers/${serverRef.id}`,
    `/servers/${serverRef.id}/channels/${channelId}`,
    `/servers//${serverRef.id}`,
    `${serverPath}/channels/invalid/settings`,
    `/servers/${encodeURIComponent(serverRef.host)}/invalid/channels/${channelId}/settings`,
    `${serverPath}/channels/${channelId}/settings/extra`,
    `/servers/%E0%A4%A/${serverRef.id}`,
  ]) {
    assert.equal(parseAppRoute(path), null, path);
  }
});

it("percent-encoded server IDs decode before validation", () => {
  const encodedId = serverRef.id.replace("1", "%31");
  assert.deepEqual(
    parseAppRoute(
      `/servers/${encodeURIComponent(serverRef.host)}/${encodedId}`
    ),
    { screen: "server", serverRef }
  );
});

it("DM routes name the DM channel's host and keep message links", () => {
  const dmChannelRef = fixtures.dmChannelRef({
    host: "localhost:7001",
    id: fixtures.uuid(4),
  });
  const path = `/dms/${encodeURIComponent(dmChannelRef.host)}/${dmChannelRef.id}`;
  const route = { screen: "dm" as const, dmChannelRef, messageId };
  const url = new URL(getAppRoutePath(route), "https://app.runelink.chat");
  assert.equal(url.pathname, path);
  assert.deepEqual(parseAppRoute(url.pathname, url.search), route);
  assert.deepEqual(parseAppRoute(`${path}/members`), {
    screen: "dm-members",
    dmChannelRef,
  });
  const settingsRoute = { screen: "dm-settings" as const, dmChannelRef };
  assert.equal(getAppRoutePath(settingsRoute), `${path}/settings`);
  assert.deepEqual(parseAppRoute(`${path}/settings`), settingsRoute);
  assert.deepEqual(parseAppRoute("/dms"), { screen: "dms" });
  assert.equal(parseAppRoute(`/dms/localhost/not-a-uuid`), null);
});

function pushedOver(previousPath: string) {
  return { previousPath };
}

it("back buttons only go back to pages in the app other than the account screen", () => {
  for (const previousPath of [serverPath, `${serverPath}/`, "/dms"]) {
    assert.ok(canGoBackInApp(pushedOver(previousPath)));
  }
  for (const state of [
    pushedOver("/auth"),
    pushedOver("/auth/"),
    pushedOver("/not-the-app"),
    { runelinkNavigation: true },
    null,
  ]) {
    assert.equal(canGoBackInApp(state), false);
  }
});

it("a thread's back button goes to its parent channel only if it was opened from it", () => {
  const channelPath = `${serverPath}/channels/${channelId}`;
  const threadPath = `${channelPath}/threads/${fixtures.uuid(9)}`;
  const serverRoute = { screen: "server" as const, serverRef };
  const channelRoute = { screen: "channel" as const, serverRef, channelId };
  const fromParent = pushedHistoryState(null, channelPath, threadPath);
  assert.deepEqual(
    threadBackRoute(serverRef, channelId, fromParent),
    channelRoute
  );
  // With a forum's list as it was, but not back to a message
  assert.deepEqual(
    threadBackRoute(
      serverRef,
      channelId,
      pushedHistoryState(
        null,
        `${channelPath}?status=all&message=${messageId}`,
        threadPath
      )
    ),
    {
      ...channelRoute,
      postListQuery: { ...DEFAULT_POST_LIST_QUERY, status: "all" },
    }
  );
  // Jumping to a message in the thread keeps where it was opened from
  const afterJump = pushedHistoryState(
    fromParent,
    threadPath,
    `${threadPath}?message=${fixtures.uuid(10)}`
  );
  assert.equal(afterJump.previousPath, threadPath);
  // As does moving on to another thread of the channel
  assert.deepEqual(
    threadBackRoute(
      serverRef,
      channelId,
      pushedHistoryState(
        fromParent,
        threadPath,
        `${channelPath}/threads/${fixtures.uuid(12)}`
      )
    ),
    channelRoute
  );
  assert.deepEqual(
    threadBackRoute(serverRef, channelId, afterJump),
    channelRoute
  );
  const otherChannelId = fixtures.serverChannelId(fixtures.uuid(11));
  for (const state of [
    pushedHistoryState(null, serverPath, threadPath),
    pushedHistoryState(
      null,
      `${serverPath}/channels/${otherChannelId}`,
      threadPath
    ),
    pushedHistoryState(
      null,
      `/servers/elsewhere.test/${serverRef.id}/channels/${channelId}`,
      threadPath
    ),
    pushedHistoryState(
      null,
      threadPath,
      `${threadPath}?message=${fixtures.uuid(10)}`
    ),
    null,
  ]) {
    assert.deepEqual(threadBackRoute(serverRef, channelId, state), serverRoute);
  }
});

it("thread links round-trip beneath their parent channel", () => {
  const threadId = fixtures.threadId(fixtures.uuid(4));
  const route = { screen: "thread" as const, serverRef, channelId, threadId };
  const path = getAppRoutePath(route);
  assert.equal(path, `${serverPath}/channels/${channelId}/threads/${threadId}`);
  assert.deepEqual(parseAppRoute(path), route);
  assert.deepEqual(parseAppRoute(path, `?message=${messageId}`), {
    ...route,
    messageId,
  });
  const settings = { ...route, screen: "thread-settings" as const };
  assert.deepEqual(parseAppRoute(getAppRoutePath(settings)), settings);
  assert.equal(parseAppRoute(`${path.slice(0, -1)}x`), null);
});

it("pushed entries count their position from the one the page loaded on", () => {
  const first = pushedHistoryState(null, serverPath, "/dms");
  assert.equal(historyIndex(null), 0);
  assert.equal(historyIndex(first), 1);
  assert.equal(historyIndex(pushedHistoryState(first, "/dms", serverPath)), 2);
  // As on an entry from before entries had positions
  assert.equal(historyIndex(pushedOver(serverPath)), 0);
});

it("links lead to pages in the app from its own host and the public instance", () => {
  vi.stubGlobal("window", { location: { host: "localhost:5173" } });
  const route = { screen: "channel" as const, serverRef, channelId, messageId };
  const path = getAppRoutePath(route);
  for (const origin of [
    "http://localhost:5173",
    "https://app.runelink.chat",
    // As written without a protocol
    "http://app.runelink.chat",
  ]) {
    assert.deepEqual(parseAppLink(`${origin}${path}`), route);
  }
  for (const href of [
    `http://localhost:3000${path}`,
    `https://runelink.chat${path}`,
    `https://app.runelink.chat.evil.example${path}`,
    `https://app.runelink.chat:8443${path}`,
    "https://app.runelink.chat/unknown",
    "https://app.runelink.chat/auth",
    "https://app.runelink.chat/authorize?client_id=a",
  ]) {
    assert.equal(parseAppLink(href), null, href);
  }
});

it("app authorization requests keep what the app asked for", () => {
  const search = `?${new URLSearchParams({
    host: "localhost:7001",
    client_id: "https://app.example/client.json",
    redirect_uri: "https://app.example/callback?a=b&c=d",
    response_type: "code",
    state: "a b&c",
    unknown: "ignored",
  })}&host=evil.example`;
  // An app can't name another host than the one that sent the user here.
  assert.deepEqual(parseAppAuthorization(search), {
    host: "localhost:7001",
    request: {
      client_id: "https://app.example/client.json",
      redirect_uri: "https://app.example/callback?a=b&c=d",
      response_type: "code",
      code_challenge: null,
      code_challenge_method: null,
      state: "a b&c",
      resource: null,
    },
  });
  assert.equal(parseAppAuthorization("?host=localhost"), null);
});
