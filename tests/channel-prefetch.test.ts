import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as ChannelPrefetchModule from "../src/lib/channel-prefetch.ts";
import type * as DmChannelsStoreModule from "../src/lib/dm-channels-store.ts";
import type * as DocumentsStoreModule from "../src/lib/documents-store.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as MembershipsStoreModule from "../src/lib/memberships-store.ts";
import type * as ThreadStateModule from "../src/lib/thread-state.ts";
import type * as MessageSoundModule from "../src/lib/message-sound.ts";
import type * as PostListStoreModule from "../src/lib/post-list-store.ts";
import type * as ServersStoreModule from "../src/lib/servers-store.ts";
import type { PendingRequest } from "./session-fixture.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { DEFAULT_POST_LIST_QUERY } from "../src/lib/post-list-query.ts";
import { accountStorageKey } from "../src/lib/account-storage.ts";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";

let prefetch: typeof ChannelPrefetchModule;
let connection: typeof RunelinkSessionModule.connectionAtom;
let notConnected: RunelinkSessionModule.NotConnectedError;
let messageSound: typeof MessageSoundModule;
let dms: typeof DmChannelsStoreModule;
let postList: typeof PostListStoreModule;
let documents: typeof DocumentsStoreModule;
let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let memberships: typeof MembershipsStoreModule;
let threadState: typeof ThreadStateModule;
let servers: typeof ServersStoreModule;
let sessionTag: typeof RunelinkSessionModule.RunelinkSession;
const requests: PendingRequest[] = [];
const session = controlledSession(requests);

const at = "2026-12-01T00:00:00Z";
const host = fixtures.host("a.example");
const server = fixtures.server({
  id: fixtures.uuid(1),
  host,
  title: "Joined",
  description: null,
  visibility: "public",
  discoverable: true,
  created_at: at,
  updated_at: at,
});
const channel = (n: number, kind: "text" | "document" | "forum") =>
  fixtures.serverChannel({
    id: fixtures.uuid(n),
    host,
    server_id: server.id,
    kind,
    ...(kind !== "document" && { text_channel_id: fixtures.uuid(n + 100) }),
    title: `channel ${n}`,
    description: null,
    parent_channel_id: null,
    position: n,
    created_at: at,
    updated_at: at,
  });
const document = channel(3, "document");
const forum = channel(4, "forum");
const ana = fixtures.userRef({ name: "ana", host });
const thread = fixtures.thread({
  id: fixtures.uuid(10),
  host,
  server_id: server.id,
  parent_channel_id: fixtures.uuid(2),
  text_channel_id: fixtures.uuid(110),
  starter_message_id: fixtures.uuid(200),
  starter_preview: { author: null, body: "Starter", deleted_at: null },
  title: null,
  creator: null,
  archived_at: null,
  message_count: 1,
  latest_message: null,
  created_at: at,
  updated_at: at,
});

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      location: { protocol: "http:" },
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    const session$ = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    );
    ({ RunelinkSession: sessionTag, connectionAtom: connection } = session$);
    notConnected = new session$.NotConnectedError();
    servers = yield* Effect.promise(
      () => import("../src/lib/servers-store.ts")
    );
    authStore = yield* Effect.promise(() => import("../src/lib/auth-store.ts"));
    memberships = yield* Effect.promise(
      () => import("../src/lib/memberships-store.ts")
    );
    threadState = yield* Effect.promise(
      () => import("../src/lib/thread-state.ts")
    );
    messageSound = yield* Effect.promise(
      () => import("../src/lib/message-sound.ts")
    );
    dms = yield* Effect.promise(
      () => import("../src/lib/dm-channels-store.ts")
    );
    postList = yield* Effect.promise(
      () => import("../src/lib/post-list-store.ts")
    );
    documents = yield* Effect.promise(
      () => import("../src/lib/documents-store.ts")
    );
    prefetch = yield* Effect.promise(
      () => import("../src/lib/channel-prefetch.ts")
    );
  })
);

afterAll(() => {
  vi.unstubAllGlobals();
});

function setMemberships(
  list: MembershipsStoreModule.MembershipsState["membershipsByUserRefKey"][string]
) {
  registry.update(memberships.membershipsAtom, (state) => ({
    ...state,
    areMembershipsCurrent: true,
    membershipsByUserRefKey: { [accountStorageKey(ana)]: list },
  }));
}

beforeEach(() => {
  requests.length = 0;
  registry.set(authStore.authAtom, {
    config: { active_account: ana, accounts: [ana] },
    authCache: { accounts: {} },
    authError: null,
  });
  setMemberships([
    {
      server,
      user_ref: ana,
      role: "member",
      joined_at: at,
      updated_at: at,
      synced_at: null,
    },
  ]);
  registry.set(threadState.threadsAtom, {
    threadByKey: { [resourceKey(thread)]: thread },
  });
  const key = resourceKey(server);
  registry.set(servers.serversAtom, {
    serverByKey: { [key]: server },
    serverWithChannelsByKey: {
      [key]: {
        server,
        channels: [channel(2, "text"), document, forum, channel(5, "text")],
      },
    },
  });
});

const serverRef = { host, id: server.id };
const load = (route: Parameters<typeof prefetch.loadLinkedPage>[0]) =>
  Effect.forkScoped(
    prefetch
      .loadLinkedPage(route)
      .pipe(Effect.provideService(sessionTag, session)),
    { startImmediately: true }
  );

it.effect("links only load what the client knows the user can open", () =>
  Effect.gen(function* () {
    const channelId = channel(2, "text").id;
    const unknownRefs = [
      { host, id: fixtures.serverId(fixtures.uuid(9)) },
      { host: fixtures.host("unknown.example"), id: server.id },
    ];
    for (const unknownRef of unknownRefs) {
      yield* load({ screen: "channel", serverRef: unknownRef, channelId });
    }
    yield* load({
      screen: "channel",
      serverRef,
      channelId: fixtures.serverChannelId(fixtures.uuid(9)),
    });
    yield* load({
      screen: "thread",
      serverRef,
      channelId,
      threadId: fixtures.threadId(fixtures.uuid(9)),
    });
    yield* load({
      screen: "dm",
      dmChannelRef: fixtures.dmChannelRef({ host, id: fixtures.uuid(9) }),
    });
    yield* load({ screen: "join", serverRef: unknownRefs[1] });
    // A thread it knows, under a channel it isn't in
    yield* load({
      screen: "thread",
      serverRef,
      channelId: document.id,
      threadId: thread.id,
    });
    assert.equal(requests.length, 0);

    // Left from another device while disconnected, so its channels still are
    // loaded
    const known = { screen: "channel", serverRef, channelId } as const;
    const joined = registry.get(memberships.membershipsAtom);
    setMemberships([]);
    yield* load(known);
    yield* load({ ...known, screen: "thread", threadId: thread.id });
    assert.equal(requests.length, 0);

    registry.set(memberships.membershipsAtom, joined);
    yield* load(known);
    yield* load({ ...known, screen: "thread", threadId: thread.id });
    assert.deepEqual(
      requests.map(({ request }) => request.type),
      ["messages_get_by_text_channel", "messages_get_by_text_channel"]
    );
  })
);

it.effect("opening a document shares the load of a hovered link to it", () =>
  Effect.gen(function* () {
    yield* load({ screen: "channel", serverRef, channelId: document.id });
    const opened = yield* Effect.forkScoped(
      documents
        .openDocument(document, document.updated_at)
        .pipe(Effect.provideService(sessionTag, session)),
      { startImmediately: true }
    );
    assert.equal(requests.length, 1);
    requests[0].resolve({
      type: "channels_get_document",
      data: { body: "Text", updated_at: at },
    });
    yield* Fiber.join(opened);
    assert.equal(
      registry.get(documents.documentsAtom)[resourceKey(document)]?.body,
      "Text"
    );
    // Another channel's removal doesn't load it again
    documents.removeDocuments([resourceKey(forum)]);
    yield* documents
      .openDocument(document, document.updated_at)
      .pipe(Effect.provideService(sessionTag, session));
    assert.equal(requests.length, 1);
    // Someone else changed it since
    yield* Effect.forkScoped(
      documents
        .openDocument(document, "2026-12-02T00:00:00Z")
        .pipe(Effect.provideService(sessionTag, session)),
      { startImmediately: true }
    );
    assert.equal(requests.length, 2);
  })
);

it.effect("a DM link loads nothing until the user's DMs are up to date", () =>
  Effect.gen(function* () {
    const dmChannel = fixtures.dmChannel({
      id: fixtures.uuid(20),
      host,
      text_channel_id: fixtures.uuid(120),
      created_at: at,
      updated_at: at,
      kind: "one_to_one",
      user_refs: [ana, fixtures.userRef({ name: "ben", host })],
    });
    const setStale = (areMembershipsStale: boolean) => {
      registry.update(dms.dmChannelsAtom, (state) => ({
        ...state,
        memberships: [
          {
            dm_channel: dmChannel,
            user_ref: ana,
            role: "member" as const,
            joined_at: at,
            updated_at: at,
            synced_at: null,
          },
        ],
        areMembershipsStale,
      }));
    };
    const link = {
      screen: "dm",
      dmChannelRef: fixtures.dmChannelRef({ host, id: dmChannel.id }),
    } as const;
    setStale(true);
    yield* load(link);
    assert.equal(requests.length, 0);
    setStale(false);
    yield* load(link);
    assert.deepEqual(
      requests.map(({ request }) => request.type),
      ["messages_get_by_text_channel"]
    );
  })
);

it.effect("a link to a forum with other filters leaves its list alone", () =>
  Effect.gen(function* () {
    const link = { screen: "channel", serverRef, channelId: forum.id } as const;
    yield* load({
      ...link,
      postListQuery: { ...DEFAULT_POST_LIST_QUERY, status: "closed" },
    });
    assert.equal(requests.length, 0);
    assert.equal(
      registry.get(postList.postListsAtom)[resourceKey(forum)],
      undefined
    );
    yield* load(link);
    assert.deepEqual(
      requests.map(({ request }) => request.type),
      ["threads_get_by_channel"]
    );
  })
);

it.effect("a link to the open conversation loads nothing", () =>
  Effect.gen(function* () {
    messageSound.setOpenTextChannel(resourceKey(textChannelRefOf(thread)));
    yield* load({
      screen: "thread",
      serverRef,
      channelId: channel(2, "text").id,
      threadId: thread.id,
    });
    messageSound.setOpenTextChannel(null);
    assert.equal(requests.length, 0);
  })
);

it.effect("server links load nothing until the user's servers are listed", () =>
  Effect.gen(function* () {
    // Not loading since an earlier test
    const unloaded = channel(5, "text");
    const listed = registry.get(memberships.membershipsAtom)
      .membershipsByUserRefKey[accountStorageKey(ana)];
    const setStatus = (status: "connected" | "reconnecting") => {
      registry.update(connection, (state) => ({
        ...state,
        status,
        connectedAccount: ana,
      }));
    };
    const list = memberships
      .fetchMembershipsByUser(ana)
      .pipe(
        Effect.provideService(sessionTag, session),
        Effect.forkScoped({ startImmediately: true })
      );
    const reply = { type: "memberships_get_by_user", data: listed } as const;
    // Hovers a link to the server, which sends a request or doesn't
    const expectPrefetch = Effect.fnUntraced(function* (isSent: boolean) {
      const sent = requests.length;
      yield* load({
        screen: "channel",
        serverRef,
        channelId: unloaded.id,
      });
      assert.equal(requests.length, isSent ? sent + 1 : sent);
    });

    setStatus("connected");
    setStatus("reconnecting");
    setStatus("connected");
    yield* expectPrefetch(false);
    const failed = yield* list;
    requests[0].reject(notConnected);
    yield* failed.pipe(Fiber.join, Effect.flip);
    yield* expectPrefetch(false);

    // The memberships change during each try, so the last may be outdated
    const outdated = yield* list;
    for (const n of [1, 2, 3]) {
      memberships.noteMembershipChanged();
      requests[n].resolve(reply);
      yield* Effect.yieldNow;
    }
    yield* Fiber.join(outdated);
    yield* expectPrefetch(false);

    const current = yield* list;
    requests[4].resolve(reply);
    yield* Fiber.join(current);
    yield* expectPrefetch(true);

    // Another account's servers aren't listed yet
    registry.update(authStore.authAtom, (state) => ({
      ...state,
      config: {
        active_account: fixtures.userRef({ name: "ben", host }),
        accounts: [],
      },
    }));
    assert.equal(
      registry.get(memberships.membershipsAtom).areMembershipsCurrent,
      false
    );
  })
);
