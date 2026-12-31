import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as ChannelStateModule from "../src/lib/channel-state.ts";
import type * as ComposerStoreModule from "../src/lib/message-composer-store.ts";
import type * as DmChannelsStoreModule from "../src/lib/dm-channels-store.ts";
import type * as DocumentsStoreModule from "../src/lib/documents-store.ts";
import type * as MembershipsStoreModule from "../src/lib/memberships-store.ts";
import type * as MessagesStoreModule from "../src/lib/messages-store.ts";
import type * as MessageSoundModule from "../src/lib/message-sound.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import type * as RunelinkUpdatesModule from "../src/lib/runelink-updates.ts";
import type * as ServersStoreModule from "../src/lib/servers-store.ts";
import type * as TypingStoreModule from "../src/lib/typing-store.ts";
import type * as UsersStoreModule from "../src/lib/users-store.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type {
  ActiveMessage,
  DmChannel,
  Host,
  Message,
  ServerChannel,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";
import type { PendingRequest } from "./session-fixture.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let dms: typeof DmChannelsStoreModule;
let documents: typeof DocumentsStoreModule;
let channels: typeof ChannelStateModule;
let composer: typeof ComposerStoreModule;
let memberships: typeof MembershipsStoreModule;
let messages: typeof MessagesStoreModule;
let messageSound: typeof MessageSoundModule;
let updates: typeof RunelinkUpdatesModule;
let servers: typeof ServersStoreModule;
let session: typeof RunelinkSessionModule;
let typing: typeof TypingStoreModule;
let users: typeof UsersStoreModule;

// Two servers on different hosts with the same IDs throughout
const serverId = fixtures.serverId(fixtures.uuid(1));
const channelId = fixtures.serverChannelId(fixtures.uuid(2));
const textChannelId = fixtures.textChannelId(fixtures.uuid(3));
const messageId = fixtures.messageId(fixtures.uuid(4));
const hosts = [fixtures.host("a.example"), fixtures.host("b.example")];
const at = "2026-11-27T12:00:00Z";
const bob = {
  name: "bob",
  host: fixtures.host("a.example"),
  display_name: null,
  role: "user" as const,
  created_at: at,
  updated_at: at,
  synced_at: null,
};

function server(host: Host) {
  return {
    id: serverId,
    host,
    title: host,
    description: null,
    visibility: "public" as const,
    discoverable: true,
    created_at: at,
    updated_at: at,
  };
}

function channel(host: Host): ServerChannel {
  return {
    id: channelId,
    host,
    server_id: serverId,
    kind: "text",
    text_channel_id: textChannelId,
    title: "general",
    description: null,
    parent_channel_id: null,
    position: 0,
    created_at: at,
    updated_at: at,
  };
}

function message(host: Host, body = "hello"): ActiveMessage {
  return {
    id: messageId,
    host,
    text_channel_id: textChannelId,
    author: null,
    profile: null,
    reply_to: null,
    reply_preview: null,
    thread_id: null,
    body,
    attachments: [],
    reactions: null,
    deleted_at: null,
    edited_at: null,
    displayed_created_at: null,
    created_at: at,
    updated_at: at,
  };
}

const serverKey = (host: Host) => resourceKey(server(host));
const channelKey = (host: Host) => resourceKey(channel(host));
const textChannelKey = (host: Host) => resourceKey({ host, id: textChannelId });

// The active account, in a group on host a
const ana = fixtures.userRef({ name: "ana", host: "a.example" });
const group: DmChannel = fixtures.dmChannel({
  id: fixtures.uuid(6),
  host: "a.example",
  text_channel_id: fixtures.uuid(7),
  created_at: at,
  updated_at: at,
  kind: "group",
  title: null,
});
const groupKey = resourceKey(group);
const groupTextChannelKey = resourceKey(textChannelRefOf(group));
const bobMember = {
  user: bob,
  profile: null,
  role: "member" as const,
  joined_at: at,
  updated_at: at,
};

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      location: { protocol: "http:" },
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    messageSound = yield* Effect.promise(
      () => import("../src/lib/message-sound.ts")
    );
    authStore = yield* Effect.promise(() => import("../src/lib/auth-store.ts"));
    dms = yield* Effect.promise(
      () => import("../src/lib/dm-channels-store.ts")
    );
    documents = yield* Effect.promise(
      () => import("../src/lib/documents-store.ts")
    );
    channels = yield* Effect.promise(
      () => import("../src/lib/channel-state.ts")
    );
    memberships = yield* Effect.promise(
      () => import("../src/lib/memberships-store.ts")
    );
    messages = yield* Effect.promise(
      () => import("../src/lib/messages-store.ts")
    );
    servers = yield* Effect.promise(
      () => import("../src/lib/servers-store.ts")
    );
    session = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    );
    composer = yield* Effect.promise(
      () => import("../src/lib/message-composer-store.ts")
    );
    updates = yield* Effect.promise(
      () => import("../src/lib/runelink-updates.ts")
    );
    typing = yield* Effect.promise(() => import("../src/lib/typing-store.ts"));
    users = yield* Effect.promise(() => import("../src/lib/users-store.ts"));
  })
);

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  registry.set(authStore.authAtom, {
    config: { active_account: ana, accounts: [ana] },
    authCache: { accounts: {} },
    authError: null,
  });
  registry.set(dms.dmChannelsAtom, {
    memberships: [],
    areMembershipsStale: false,
    membershipsError: null,
    membersByDmChannelKey: {},
    isLoadingMembersByDmChannelKey: {},
  });
  registry.set(composer.messageComposerAtom, {});
  registry.set(users.usersAtom, { userByRefKey: {}, deletedUntilByRefKey: {} });
  registry.set(typing.typingAtom, { userRefsByTextChannelKey: {} });
  const entries = <T>(value: (host: Host) => T) =>
    Object.fromEntries(hosts.map((host) => [serverKey(host), value(host)]));
  registry.set(servers.serversAtom, {
    serverByKey: entries(server),
    serverWithChannelsByKey: entries((host) => ({
      server: server(host),
      channels: [channel(host)],
    })),
  });
  registry.set(channels.channelsAtom, {
    channelsByServerKey: entries((host) => [channel(host)]),
    channelByKey: Object.fromEntries(
      hosts.map((host) => [resourceKey(channel(host)), channel(host)])
    ),
  });
  registry.set(memberships.membershipsAtom, {
    membershipsByUserRefKey: {},
    areMembershipsStale: false,
    areMembershipsCurrent: true,
    membersByServerKey: entries(() => [bobMember]),
    hasFetchedMembersByServerKey: entries(() => true),
    isLoadingByServerKey: {},
  });
  registry.set(messages.messagesAtom, {
    messagesByTextChannelKey: Object.fromEntries(
      hosts.map((host) => [textChannelKey(host), [message(host)]])
    ),
    isLoadingByTextChannelKey: {},
    errorByTextChannelKey: {},
    windowByTextChannelKey: {},
    jumpByTextChannelKey: {},
  });
});

const [a, b] = hosts;

it("updates about a server affect it and not another host's with the same ID", () => {
  updates.handleRunelinkUpdate({
    type: "message_upserted",
    data: message(a, "edited"),
  });
  const byTextChannel = registry.get(
    messages.messagesAtom
  ).messagesByTextChannelKey;
  assert.equal(byTextChannel[textChannelKey(a)]?.[0]?.body, "edited");
  assert.equal(byTextChannel[textChannelKey(b)]?.[0]?.body, "hello");

  updates.handleRunelinkUpdate({
    type: "membership_deleted",
    data: { server_ref: { host: a, id: serverId }, user_ref: bob },
  });
  const members = registry.get(memberships.membershipsAtom).membersByServerKey;
  assert.deepEqual(members[serverKey(a)], []);
  assert.equal(members[serverKey(b)]?.length, 1);

  updates.handleRunelinkUpdate({
    type: "channel_deleted",
    data: { server_ref: { host: a, id: serverId }, channel_id: channelId },
  });
  const channelState = registry.get(channels.channelsAtom);
  assert.deepEqual(channelState.channelsByServerKey[serverKey(a)], []);
  assert.equal(channelState.channelsByServerKey[serverKey(b)]?.length, 1);
  assert.ok(!(resourceKey(channel(a)) in channelState.channelByKey));
  assert.ok(resourceKey(channel(b)) in channelState.channelByKey);
  const messageState = registry.get(messages.messagesAtom);
  assert.ok(!(textChannelKey(a) in messageState.messagesByTextChannelKey));
  assert.ok(textChannelKey(b) in messageState.messagesByTextChannelKey);

  updates.handleRunelinkUpdate({
    type: "server_deleted",
    data: { server_ref: { host: a, id: serverId } },
  });
  const serverState = registry.get(servers.serversAtom);
  assert.deepEqual(Object.keys(serverState.serverByKey), [serverKey(b)]);
  assert.deepEqual(Object.keys(serverState.serverWithChannelsByKey), [
    serverKey(b),
  ]);
  assert.ok(
    serverKey(b) in registry.get(memberships.membershipsAtom).membersByServerKey
  );
});

it("deleting a message closes only its own host's edit", () => {
  const edit = (host: Host) => {
    composer.updateComposer(textChannelKey(host), (current) => ({
      ...current,
      focusedInput: "edit",
      editing: {
        session: {},
        message: message(host),
        body: "draft",
        attachments: [],
        selection: null,
        isSaving: false,
        error: null,
      },
    }));
  };
  edit(a);
  edit(b);
  const deleted: Message = {
    ...message(a),
    body: null,
    deleted_at: at,
  };
  updates.handleRunelinkUpdate({ type: "message_upserted", data: deleted });
  assert.equal(composer.getComposer(textChannelKey(a)).editing, null);
  assert.notEqual(composer.getComposer(textChannelKey(b)).editing, null);
});

it("deleting a post's starter closes its edit in the post", () => {
  // A forum's messages, which the starter is among, aren't loaded
  const starter = {
    ...message(a),
    text_channel_id: fixtures.textChannelId(fixtures.uuid(9)),
  };
  composer.updateComposer(textChannelKey(a), (current) => ({
    ...current,
    focusedInput: "edit",
    editing: {
      session: {},
      message: starter,
      body: "draft",
      attachments: [],
      selection: null,
      isSaving: false,
      error: null,
    },
  }));
  updates.handleRunelinkUpdate({
    type: "message_upserted",
    data: { ...starter, body: null, deleted_at: at },
  });
  assert.equal(composer.getComposer(textChannelKey(a)).editing, null);
});

it("only a new message hides its author's typing", () => {
  const textChannelRef = { host: a, id: textChannelId };
  const author = { name: bob.name, host: bob.host };
  const other = { name: "carol", host: b };
  const typingUsers = () =>
    registry.get(typing.typingAtom).userRefsByTextChannelKey[textChannelKey(a)];
  typing.applyChannelTyping({
    text_channel_ref: textChannelRef,
    user_refs: [author, other],
  });
  // The host sends a save without changes like the message it saved.
  updates.handleRunelinkUpdate({
    type: "message_upserted",
    data: { ...message(a), author: bob },
  });
  assert.deepEqual(typingUsers(), [author, other]);
  updates.handleRunelinkUpdate({
    type: "message_upserted",
    data: {
      ...message(a, "new"),
      id: fixtures.messageId(fixtures.uuid(5)),
      author: bob,
      created_at: "2026-11-27T12:00:01Z",
      updated_at: "2026-11-27T12:00:01Z",
    },
  });
  assert.deepEqual(typingUsers(), [other]);
});

it("leaving a server forgets who is typing in its channels", () => {
  typing.applyChannelTyping({
    text_channel_ref: { host: a, id: textChannelId },
    user_refs: [{ name: bob.name, host: bob.host }],
  });
  updates.removeServerState({ host: a, id: serverId });
  assert.deepEqual(
    registry.get(typing.typingAtom).userRefsByTextChannelKey,
    {}
  );
});

it("deleting a channel or leaving a server forgets its documents", () => {
  const document = { body: "text", updated_at: at };
  registry.set(documents.documentsAtom, {
    [channelKey(a)]: document,
    [channelKey(b)]: document,
  });
  updates.removeServerState({ host: a, id: serverId });
  assert.deepEqual(registry.get(documents.documentsAtom), {
    [channelKey(b)]: document,
  });
  updates.removeChannelState({ host: b, id: serverId }, channelId);
  assert.deepEqual(registry.get(documents.documentsAtom), {});
});

it("documents belong to the active account", () => {
  registry.set(documents.documentsAtom, {
    [channelKey(a)]: { body: "text", updated_at: at },
  });
  registry.set(authStore.authAtom, {
    config: { active_account: bob, accounts: [ana, bob] },
    authCache: { accounts: {} },
    authError: null,
  });
  assert.deepEqual(registry.get(documents.documentsAtom), {});
});

it("an update about a DM the account's list misses lists it again", () => {
  updates.handleRunelinkUpdate({ type: "dm_channel_upserted", data: group });
  const state = registry.get(dms.dmChannelsAtom);
  assert.deepEqual(state.memberships, []);
  assert.equal(state.areMembershipsStale, true);
});

it("a DM started before the account's list loads counts as a DM", () => {
  const newDm = fixtures.dmChannel({
    id: fixtures.uuid(8),
    host: "a.example",
    text_channel_id: fixtures.uuid(9),
    created_at: at,
    updated_at: at,
    kind: "group",
    title: null,
  });
  registry.set(dms.dmChannelsAtom, {
    ...registry.get(dms.dmChannelsAtom),
    memberships: null,
  });
  updates.handleRunelinkUpdate({ type: "dm_channel_upserted", data: newDm });
  assert.equal(messageSound.isDm(resourceKey(textChannelRefOf(newDm))), true);
});

it("the account's own DM membership adds the DM with its role", () => {
  updates.handleRunelinkUpdate({
    type: "dm_membership_upserted",
    data: {
      dm_channel: group,
      user: { ...bob, name: ana.name },
      role: "admin",
      joined_at: at,
      updated_at: at,
      synced_at: null,
    },
  });
  const { memberships: dmMemberships } = registry.get(dms.dmChannelsAtom);
  assert.equal(dmMemberships?.length, 1);
  assert.deepEqual(dmMemberships[0]?.dm_channel, group);
  assert.equal(dmMemberships[0]?.role, "admin");
});

it("deleting the account's own DM membership removes what was loaded for it", () => {
  registry.set(dms.dmChannelsAtom, {
    memberships: [
      {
        dm_channel: group,
        user_ref: ana,
        role: "member",
        joined_at: at,
        updated_at: at,
        synced_at: null,
      },
    ],
    areMembershipsStale: false,
    membershipsError: null,
    membersByDmChannelKey: { [groupKey]: [bobMember] },
    isLoadingMembersByDmChannelKey: {},
  });
  registry.set(messages.messagesAtom, {
    ...registry.get(messages.messagesAtom),
    messagesByTextChannelKey: {
      ...registry.get(messages.messagesAtom).messagesByTextChannelKey,
      [groupTextChannelKey]: [],
    },
  });

  updates.handleRunelinkUpdate({
    type: "dm_membership_deleted",
    data: { dm_channel_ref: group, user_ref: ana },
  });
  const state = registry.get(dms.dmChannelsAtom);
  assert.deepEqual(state.memberships, []);
  assert.ok(!(groupKey in state.membersByDmChannelKey));
  assert.ok(
    !(
      groupTextChannelKey in
      registry.get(messages.messagesAtom).messagesByTextChannelKey
    )
  );
});

it("a message's copy of the active account never stands in for its profile", () => {
  // Peer hosts store remote users with the user role
  const anaCopy = { ...bob, name: ana.name, host: ana.host };
  updates.handleRunelinkUpdate({
    type: "message_upserted",
    data: { ...message(b), author: anaCopy },
  });
  updates.handleRunelinkUpdate({
    type: "message_upserted",
    data: { ...message(a), author: bob },
  });
  assert.deepEqual(Object.keys(registry.get(users.usersAtom).userByRefKey), [
    "bob@a.example",
  ]);
});

it.effect("lists that may predate an update are fetched again", () =>
  Effect.gen(function* () {
    const requests: PendingRequest[] = [];
    const run = <A, E>(
      effect: Effect.Effect<A, E, RunelinkSessionModule.RunelinkSession>
    ) =>
      effect.pipe(
        Effect.provideService(
          session.RunelinkSession,
          controlledSession(requests)
        ),
        Effect.forkScoped({ startImmediately: true })
      );
    const serverRef = { host: a, id: serverId };
    registry.set(servers.serversAtom, {
      serverByKey: {},
      serverWithChannelsByKey: {},
    });

    const channelsLoad = yield* run(servers.fetchServerWithChannels(serverRef));
    updates.handleRunelinkUpdate({
      type: "channel_upserted",
      data: channel(a),
    });
    const listChannels = (list: ServerChannel[]) => ({
      type: "servers_get_with_channels" as const,
      data: { server: server(a), channels: list },
    });
    requests[0].resolve(listChannels([]));
    yield* Effect.yieldNow;
    requests[1].resolve(listChannels([channel(a)]));
    yield* Fiber.join(channelsLoad);
    assert.deepEqual(
      registry.get(servers.serversAtom).serverWithChannelsByKey[serverKey(a)]
        ?.channels,
      [channel(a)]
    );

    const membersLoad = yield* run(memberships.fetchMembersByServer(serverRef));
    updates.handleRunelinkUpdate({
      type: "membership_deleted",
      data: { server_ref: serverRef, user_ref: bob },
    });
    requests[2].resolve({
      type: "memberships_get_members_by_server",
      data: [bobMember],
    });
    yield* Effect.yieldNow;
    requests[3].resolve({
      type: "memberships_get_members_by_server",
      data: [],
    });
    yield* Fiber.join(membersLoad);
    assert.deepEqual(
      registry.get(memberships.membershipsAtom).membersByServerKey[
        serverKey(a)
      ],
      []
    );
  })
);

it.effect("a server deleted before it loads leaves the account's list", () =>
  Effect.gen(function* () {
    const listed = [server(a), server(b)].map((joined) => ({
      server: joined,
      user_ref: ana,
      role: "member" as const,
      joined_at: at,
      updated_at: at,
      synced_at: null,
    }));
    const anaKey = "ana@a.example";
    registry.set(servers.serversAtom, {
      serverByKey: {},
      serverWithChannelsByKey: {},
    });
    registry.set(memberships.membershipsAtom, {
      ...registry.get(memberships.membershipsAtom),
      membershipsByUserRefKey: { [anaKey]: listed },
    });
    const listedHosts = () =>
      registry
        .get(memberships.membershipsAtom)
        .membershipsByUserRefKey[anaKey]?.map((entry) => entry.server.host);

    // As after reconnecting
    const requests: PendingRequest[] = [];
    const load = yield* memberships
      .fetchMembershipsByUser(ana)
      .pipe(
        Effect.provideService(
          session.RunelinkSession,
          controlledSession(requests)
        ),
        Effect.forkScoped({ startImmediately: true })
      );
    updates.handleRunelinkUpdate({
      type: "server_deleted",
      data: { server_ref: { host: a, id: serverId } },
    });
    assert.deepEqual(listedHosts(), [b]);

    // A list from before the deletion doesn't bring it back
    requests[0].resolve({ type: "memberships_get_by_user", data: listed });
    yield* Effect.yieldNow;
    assert.deepEqual(listedHosts(), [b]);
    requests[1].resolve({
      type: "memberships_get_by_user",
      data: listed.slice(1),
    });
    yield* Fiber.join(load);
    assert.deepEqual(listedHosts(), [b]);
  })
);

const unloadedServers = { serverByKey: {}, serverWithChannelsByKey: {} };
const serverReply = (title: string) => ({
  type: "servers_get_with_channels" as const,
  data: { server: { ...server(a), title }, channels: [channel(a)] },
});

// Loads a server up to its first reply, which waits to be applied until
// `apply` opens
const loadServerUntilReply = Effect.fnUntraced(function* (
  requests: PendingRequest[],
  apply: Latch.Latch
) {
  registry.set(servers.serversAtom, unloadedServers);
  const loading = yield* servers
    .fetchServerWithChannels({ host: a, id: serverId }, apply.await)
    .pipe(
      Effect.provideService(
        session.RunelinkSession,
        controlledSession(requests)
      ),
      Effect.forkScoped({ startImmediately: true })
    );
  requests[0].resolve(serverReply("Old"));
  yield* Effect.yieldNow;
  return loading;
});

it.effect("a server renamed while its reply waits keeps its new name", () =>
  Effect.gen(function* () {
    const requests: PendingRequest[] = [];
    const apply = yield* Latch.make();
    const loading = yield* loadServerUntilReply(requests, apply);
    updates.handleRunelinkUpdate({
      type: "server_upserted",
      data: { ...server(a), title: "New", updated_at: "2026-11-27T12:01:00Z" },
    });
    yield* apply.open;
    yield* Effect.yieldNow;
    assert.equal(requests.length, 2);
    requests[1].resolve(serverReply("New"));
    assert.equal((yield* Fiber.join(loading)).server.title, "New");
  })
);

it.effect("a server deleted while its reply waits isn't added", () =>
  Effect.gen(function* () {
    const requests: PendingRequest[] = [];
    const apply = yield* Latch.make();
    const loading = yield* loadServerUntilReply(requests, apply);
    updates.handleRunelinkUpdate({
      type: "server_deleted",
      data: { server_ref: { host: a, id: serverId } },
    });
    yield* apply.open;
    yield* Effect.yieldNow;
    assert.equal(requests.length, 2);
    requests[1].reject(new session.NotConnectedError());
    yield* loading.pipe(Fiber.join, Effect.flip);
    assert.deepEqual(registry.get(servers.serversAtom), unloadedServers);
  })
);

it("servers follow the order they're moved to, with ones joined later last", () => {
  const membership = {
    profile: null,
    role: "member" as const,
    joined_at: at,
    updated_at: at,
    synced_at: null,
  };
  const anaKey = "ana@a.example";
  registry.set(memberships.membershipsAtom, {
    ...registry.get(memberships.membershipsAtom),
    membershipsByUserRefKey: {
      [anaKey]: [
        { ...membership, server: server(a), user_ref: ana },
        { ...membership, server: server(b), user_ref: ana },
      ],
    },
  });
  const order = () =>
    registry
      .get(memberships.membershipsAtom)
      .membershipsByUserRefKey[anaKey]?.map((entry) => entry.server.host);

  updates.handleRunelinkUpdate({
    type: "servers_moved",
    data: { server_refs: [server(b), server(a)] },
  });
  assert.deepEqual(order(), [b, a]);
  const isStale = () =>
    registry.get(memberships.membershipsAtom).areMembershipsStale;
  assert.equal(isStale(), false);

  const c = fixtures.host("c.example");
  updates.handleRunelinkUpdate({
    type: "membership_upserted",
    data: { ...membership, server: server(c), user: { ...bob, ...ana } },
  });
  assert.deepEqual(order(), [b, a, c]);
  assert.equal(isStale(), true);

  updates.handleRunelinkUpdate({
    type: "membership_upserted",
    data: {
      ...membership,
      role: "admin",
      server: server(b),
      user: { ...bob, ...ana },
    },
  });
  assert.deepEqual(order(), [b, a, c]);
});
