import type * as MessagesStoreModule from "../src/lib/messages-store.ts";
import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as ChannelNavigationHintsModule from "../src/lib/channel-navigation-hints.ts";
import type * as RunelinkUpdatesModule from "../src/lib/runelink-updates.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import type * as UsersStoreModule from "../src/lib/users-store.ts";
import assert from "node:assert/strict";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  it,
  vi,
} from "@effect/vitest";
import {
  RunelinkBadRequestError,
  RunelinkDuplicateMessageError,
  RunelinkProtocolError,
  resourceKey,
  textChannelRefOf,
} from "@runelink/sdk";
import type {
  ActiveMessage,
  Host,
  Message,
  MessageId,
  ResourceKey,
  TextChannelId,
  UserRef,
} from "@runelink/sdk";
import type { AppRoute } from "../src/lib/app-route.ts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";
import type { PendingRequest } from "./session-fixture.ts";

let messages: typeof MessagesStoreModule;
let registry: typeof AtomRegistryModule.appAtomRegistry;
let hints: typeof ChannelNavigationHintsModule;
let updates: typeof RunelinkUpdatesModule;
let users: typeof UsersStoreModule;
let session: RunelinkSessionModule.RunelinkSession["Service"];
let sessionTag: typeof RunelinkSessionModule.RunelinkSession;

let connection: typeof RunelinkSessionModule.connectionAtom;
let NotConnectedError: typeof RunelinkSessionModule.NotConnectedError;
const requests: PendingRequest[] = [];
const storage = new Map<string, string>();
const peer = fixtures.host("peer.example");
// The text channel most tests use
const channel = fixtures.uuid(101);
const message = fixtures.activeMessage({
  id: fixtures.uuid(102),
  host: peer,
  text_channel_id: channel,
  author: null,
  edited_at: null,
  reply_to: null,
  body: "original",
  deleted_at: null,
  created_at: "2026-11-10T12:00:00Z",
  updated_at: "2026-11-10T12:00:00Z",
});

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      location: { protocol: "http:" },
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    });
    const session$ = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    );
    sessionTag = session$.RunelinkSession;
    ({ connectionAtom: connection, NotConnectedError } = session$);
    // Requests wait until a test settles them.
    session = controlledSession(requests);
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    hints = yield* Effect.promise(
      () => import("../src/lib/channel-navigation-hints.ts")
    );
    updates = yield* Effect.promise(
      () => import("../src/lib/runelink-updates.ts")
    );
    messages = yield* Effect.promise(
      () => import("../src/lib/messages-store.ts")
    );
    users = yield* Effect.promise(() => import("../src/lib/users-store.ts"));
  })
);

function getMessageState() {
  return registry.get(messages.messagesAtom);
}

// The key of a text channel, on the peer host unless given
function textChannelKey(id: string, host = peer): ResourceKey<TextChannelId> {
  return resourceKey({ host, id: fixtures.textChannelId(id) });
}

function fetchMessages(id: string, host = peer) {
  return messages.fetchLatestMessages({
    host,
    id: fixtures.textChannelId(id),
  });
}

function startPrefetch(
  account: UserRef,
  route: AppRoute,
  cachedMessages?: Record<ResourceKey<TextChannelId>, readonly Message[]>
) {
  const hinted = hints.hintedChannel(account, route);
  return hinted?.kind === "text"
    ? hints.startChannelNavigationPrefetch(
        textChannelRefOf(hinted),
        cachedMessages
      )
    : Effect.void;
}

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  messages.resetMessages();
  registry.set(users.usersAtom, {
    userByRefKey: {},
    deletedUntilByRefKey: {},
  });
  requests.length = 0;
  storage.clear();
});

const noAssetUrls = { asset_urls: [], deferred_asset_urls: [] };

function pageBefore({ request }: PendingRequest) {
  assert.ok(request.type === "messages_get_by_text_channel");
  return request.data.before;
}

// Replies with a page of messages, newest first
function reply(
  request: PendingRequest,
  history: readonly Message[] = [message],
  hasMore = false
) {
  request.resolve({
    type: "messages_get_by_text_channel",
    data: {
      messages: history,
      has_more_before: hasMore,
      has_more_after: false,
      ...noAssetUrls,
    },
  });
}

const tombstone = (target: ActiveMessage) =>
  fixtures.message({
    ...target,
    body: null,
    deleted_at: "2026-11-10T12:01:00Z",
    updated_at: "2026-11-10T12:01:00Z",
  });

it.effect(
  "prefetch and selection share an in-flight request and retain cached history",
  () =>
    Effect.gen(function* () {
      const prefetch = yield* Effect.forkScoped(fetchMessages(channel), {
        startImmediately: true,
      });
      const selection = yield* Effect.forkScoped(fetchMessages(channel), {
        startImmediately: true,
      });
      assert.equal(requests.length, 1);
      const [{ request }] = requests;
      assert.equal(request.type, "messages_get_by_text_channel");
      assert.deepEqual(request.data.text_channel_ref, {
        host: peer,
        id: channel,
      });
      reply(requests[0]);
      yield* Fiber.join(prefetch);
      yield* Fiber.join(selection);
      yield* fetchMessages(channel);
      assert.equal(requests.length, 1);
      assert.deepEqual(
        getMessageState().messagesByTextChannelKey[textChannelKey(channel)],
        [message]
      );
      assert.equal(
        getMessageState().isLoadingByTextChannelKey[textChannelKey(channel)],
        false
      );
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("history preserves live edits received during a prefetch", () =>
  Effect.gen(function* () {
    const pending = yield* Effect.forkScoped(fetchMessages(channel), {
      startImmediately: true,
    });
    assert.deepEqual(
      getMessageState().messagesByTextChannelKey[textChannelKey(channel)],
      []
    );
    const edited = {
      ...message,
      body: "edited",
      updated_at: "2026-11-10T12:01:00Z",
    };
    registry.update(messages.messagesAtom, (state) => ({
      ...state,
      messagesByTextChannelKey: { [textChannelKey(channel)]: [edited] },
    }));
    reply(requests[0]);
    yield* Fiber.join(pending);
    assert.deepEqual(
      getMessageState().messagesByTextChannelKey[textChannelKey(channel)],
      [edited]
    );
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("a failed prefetch can retry when the channel opens", () =>
  Effect.gen(function* () {
    const pending = yield* Effect.forkScoped(fetchMessages(channel), {
      startImmediately: true,
    });
    requests[0].reject(new NotConnectedError());
    assert.equal(
      (yield* pending.pipe(Fiber.join, Effect.flip))._tag,
      "NotConnectedError"
    );
    assert.equal(
      getMessageState().isLoadingByTextChannelKey[textChannelKey(channel)],
      false
    );
    assert.equal(
      getMessageState().errorByTextChannelKey[textChannelKey(channel)],
      "You're not connected. Try again once you're connected."
    );
    const retry = yield* Effect.forkScoped(fetchMessages(channel), {
      startImmediately: true,
    });
    assert.equal(
      getMessageState().errorByTextChannelKey[textChannelKey(channel)],
      null
    );
    assert.equal(requests.length, 2);
    reply(requests[1]);
    yield* Fiber.join(retry);
    assert.ok(
      textChannelKey(channel) in getMessageState().windowByTextChannelKey
    );
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect.each(["history", "failure"])(
  "reset ignores an old account's late %s without disturbing a new fetch",
  (caseName) =>
    Effect.gen(function* () {
      const fails = caseName === "failure";
      const old = yield* Effect.forkScoped(fetchMessages(channel), {
        startImmediately: true,
      });
      messages.resetMessages();
      const current = yield* Effect.forkScoped(fetchMessages(channel), {
        startImmediately: true,
      });
      if (fails) {
        requests[0].reject(
          new RunelinkProtocolError({ reason: "old failure" })
        );
        assert.match(
          (yield* old.pipe(Fiber.join, Effect.flip)).message,
          /old failure/u
        );
      } else {
        reply(requests[0]);
        yield* Fiber.join(old);
      }
      assert.deepEqual(
        getMessageState().messagesByTextChannelKey[textChannelKey(channel)],
        []
      );
      assert.equal(
        getMessageState().errorByTextChannelKey[textChannelKey(channel)],
        null
      );
      assert.equal(
        getMessageState().isLoadingByTextChannelKey[textChannelKey(channel)],
        true
      );
      const again = yield* Effect.forkScoped(fetchMessages(channel), {
        startImmediately: true,
      });
      assert.equal(requests.length, 2);
      reply(requests[1], []);
      yield* Fiber.join(current);
      yield* Fiber.join(again);
      assert.deepEqual(
        getMessageState().messagesByTextChannelKey[textChannelKey(channel)],
        []
      );
      assert.ok(
        textChannelKey(channel) in getMessageState().windowByTextChannelKey
      );
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect.each(["history", "failure"])(
  "a late %s does not restore a removed channel",
  (caseName) =>
    Effect.gen(function* () {
      const fails = caseName === "failure";
      const empty = getMessageState();
      const pending = yield* Effect.forkScoped(fetchMessages(channel), {
        startImmediately: true,
      });
      // Removed, such as by a deletion update
      messages.removeTextChannelState([textChannelKey(channel)]);
      if (fails) {
        requests[0].reject(new NotConnectedError());
        assert.equal(
          (yield* pending.pipe(Fiber.join, Effect.flip))._tag,
          "NotConnectedError"
        );
      } else {
        reply(requests[0]);
        yield* Fiber.join(pending);
      }
      assert.deepEqual(getMessageState(), empty);
    }).pipe(Effect.provideService(sessionTag, session))
);

const account = fixtures.userRef({ name: "alice", host: "example.com" });
const serverId = "11111111-1111-4111-8111-111111111111";
const channelId = "22222222-2222-4222-8222-222222222222";
const textId = "33333333-3333-4333-8333-333333333333";
const otherChannelId = "44444444-4444-4444-8444-444444444444";
const otherTextId = "55555555-5555-4555-8555-555555555555";
const route = {
  screen: "channel",
  serverRef: fixtures.serverRef({ host: peer, id: serverId }),
  channelId: fixtures.serverChannelId(channelId),
} as const;
const hintedMessage = fixtures.activeMessage({
  ...message,
  text_channel_id: textId,
});
function serverSnapshot(
  host: Host,
  channels: readonly (
    | { id: string; kind: "text" | "forum"; text_channel_id: string }
    | { id: string; kind: "category" | "document" }
  )[]
) {
  const fields = {
    title: "Test",
    description: null,
    visibility: "public" as const,
    discoverable: true,
    created_at: message.created_at,
    updated_at: message.updated_at,
  };
  return {
    server: fixtures.server({ ...fields, id: serverId, host }),
    channels: channels.map((snapshotChannel) =>
      fixtures.serverChannel({
        ...fields,
        ...snapshotChannel,
        host,
        server_id: serverId,
        position: 0,
        parent_channel_id: null,
      })
    ),
  };
}
function remember(
  host = peer,
  channels: Parameters<typeof serverSnapshot>[1] = [
    { id: channelId, kind: "text", text_channel_id: textId },
    { id: otherChannelId, kind: "text", text_channel_id: otherTextId },
  ]
) {
  hints.rememberChannelNavigationHints(account, {
    [resourceKey({ host, id: fixtures.serverId(serverId) })]: serverSnapshot(
      host,
      channels
    ),
  });
}

it.effect(
  "all known channel mappings can start a request in a new tab, scoped by account",
  () =>
    Effect.gen(function* () {
      remember();
      yield* startPrefetch({ ...account, name: "bob" }, route);
      assert.equal(requests.length, 0);
      yield* startPrefetch(account, {
        ...route,
        channelId: fixtures.serverChannelId(otherChannelId),
      });
      assert.equal(requests.length, 1);
      const [{ request }] = requests;
      assert.equal(request.type, "messages_get_by_text_channel");
      assert.deepEqual(request.data.text_channel_ref, {
        host: peer,
        id: otherTextId,
      });
      assert.deepEqual(getMessageState().messagesByTextChannelKey, {});
      reply(requests[0], []);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "speculative history stays hidden until metadata confirms it, retaining live edits",
  () =>
    Effect.gen(function* () {
      remember();
      yield* startPrefetch(account, route);
      reply(requests[0], [hintedMessage]);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      const edited = {
        ...hintedMessage,
        body: "live edit",
        updated_at: "2026-11-10T12:01:00Z",
      };
      updates.handleRunelinkUpdate({ type: "message_upserted", data: edited });
      assert.deepEqual(getMessageState().messagesByTextChannelKey, {});
      yield* fetchMessages(textId);
      assert.equal(requests.length, 1);
      assert.deepEqual(
        getMessageState().messagesByTextChannelKey[textChannelKey(textId)],
        [edited]
      );
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "confirming metadata while speculation is pending shares the request",
  () =>
    Effect.gen(function* () {
      remember();
      yield* startPrefetch(account, route);
      const selected = yield* Effect.forkScoped(fetchMessages(textId), {
        startImmediately: true,
      });
      assert.equal(requests.length, 1);
      reply(requests[0], [hintedMessage]);
      yield* Fiber.join(selected);
      assert.ok(
        textChannelKey(textId) in getMessageState().windowByTextChannelKey
      );
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect.each(["text-channel ID", "host"])(
  "a stale %s is discarded and fresh metadata wins",
  (caseName) =>
    Effect.gen(function* () {
      const changedHost = caseName === "host";
      remember();
      yield* startPrefetch(account, route);
      const correctId = changedHost ? textId : otherTextId;
      const correctHost = changedHost
        ? fixtures.host("new-peer.example")
        : peer;
      const selected = yield* Effect.forkScoped(
        fetchMessages(correctId, correctHost),
        { startImmediately: true }
      );
      assert.equal(requests.length, 2);
      reply(requests[0], [hintedMessage]);
      reply(requests[1], []);
      yield* Fiber.join(selected);
      assert.deepEqual(getMessageState().messagesByTextChannelKey, {
        [textChannelKey(correctId, correctHost)]: [],
      });
      assert.ok(
        textChannelKey(correctId, correctHost) in
          getMessageState().windowByTextChannelKey
      );
    }).pipe(Effect.provideService(sessionTag, session))
);
it.effect("failed speculation falls back to an ordinary request", () =>
  Effect.gen(function* () {
    remember();
    yield* startPrefetch(account, route);
    requests[0].reject(new RunelinkProtocolError({ reason: "stale hint" }));
    const selected = yield* Effect.forkScoped(fetchMessages(textId), {
      startImmediately: true,
    });
    // Allow the failed speculative request to reach the fallback.
    yield* Effect.yieldNow;
    assert.equal(requests.length, 2);
    reply(requests[1], []);
    yield* Fiber.join(selected);
    assert.equal(
      getMessageState().errorByTextChannelKey[textChannelKey(textId)],
      null
    );
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "reset during speculation prevents a fallback request under the next account",
  () =>
    Effect.gen(function* () {
      remember();
      yield* startPrefetch(account, route);
      const selected = yield* Effect.forkScoped(fetchMessages(textId), {
        startImmediately: true,
      });
      messages.resetMessages();
      requests[0].reject(new RunelinkProtocolError({ reason: "old account" }));
      yield* Fiber.join(selected);
      assert.equal(requests.length, 1);
      assert.deepEqual(getMessageState().messagesByTextChannelKey, {});
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "fresh snapshots remove deleted channel hints and categories, preserving other accounts",
  () =>
    Effect.gen(function* () {
      remember();
      hints.rememberChannelNavigationHints(
        { ...account, name: "bob" },
        {
          [resourceKey({ host: peer, id: fixtures.serverId(serverId) })]:
            serverSnapshot(peer, [
              { id: channelId, kind: "text", text_channel_id: textId },
            ]),
        }
      );
      remember(peer, [{ id: channelId, kind: "category" }]);
      yield* startPrefetch(account, route);
      yield* startPrefetch(account, {
        ...route,
        channelId: fixtures.serverChannelId(otherChannelId),
      });
      assert.equal(requests.length, 0);
      yield* startPrefetch({ ...account, name: "bob" }, route);
      assert.equal(requests.length, 1);
      reply(requests[0], []);
    }).pipe(Effect.provideService(sessionTag, session))
);

it("forums and documents are hinted by kind", () => {
  remember(peer, [
    { id: channelId, kind: "forum", text_channel_id: textId },
    { id: otherChannelId, kind: "document" },
  ]);
  const ref = { host: peer, server_id: fixtures.serverId(serverId) };
  assert.deepEqual(hints.hintedChannel(account, route), {
    ...ref,
    id: channelId,
    kind: "forum",
    text_channel_id: textId,
  });
  assert.deepEqual(
    hints.hintedChannel(account, {
      ...route,
      channelId: fixtures.serverChannelId(otherChannelId),
    }),
    { ...ref, id: otherChannelId, kind: "document" }
  );
});

it.effect(
  "blocked or malformed storage falls back without disrupting normal loading",
  () =>
    Effect.gen(function* () {
      storage.set("runelink.demo.channel-navigation-hints.v2", "{bad json");
      yield* startPrefetch(account, route);
      assert.equal(requests.length, 0);
      const setItem = window.localStorage.setItem.bind(window.localStorage);
      window.localStorage.setItem = () => {
        throw new Error("quota");
      };
      yield* Effect.sync(() => {
        remember();
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            window.localStorage.setItem = setItem;
          })
        )
      );
      const selected = yield* Effect.forkScoped(fetchMessages(textId), {
        startImmediately: true,
      });
      reply(requests[0], []);
      yield* Fiber.join(selected);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "startup does not refetch a channel already cached or loading on reconnect",
  () =>
    Effect.gen(function* () {
      remember();
      yield* startPrefetch(account, route, { [textChannelKey(textId)]: [] });
      assert.equal(requests.length, 0);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "a deletion closes its edit, with a notice only if another session deleted it",
  (t) =>
    Effect.gen(function* () {
      const composer = yield* Effect.promise(
        () => import("../src/lib/message-composer-store.ts")
      );
      const notices: string[] = [];
      updates.setUpdateNotifier((notice) => {
        notices.push(notice);
      });
      t.onTestFinished(() => {
        updates.setUpdateNotifier(undefined);
        registry.set(composer.messageComposerAtom, {});
      });
      const other = fixtures.activeMessage({
        ...message,
        id: fixtures.uuid(103),
      });
      registry.update(messages.messagesAtom, (state) => ({
        ...state,
        messagesByTextChannelKey: {
          [textChannelKey(channel)]: [message, other],
        },
      }));
      const channelKey = textChannelKey(fixtures.uuid(104));
      const edit = (target: ActiveMessage) => {
        composer.updateComposer(channelKey, (currentComposer) => ({
          ...currentComposer,
          focusedInput: "edit",
          editing: {
            session: {},
            message: target,
            body: "draft",
            attachments: [],
            selection: null,
            isSaving: false,
            error: null,
          },
        }));
      };
      // The host sends the deletion update before replying to this client.
      edit(message);
      const deleting = yield* Effect.forkScoped(
        messages.deleteMessage(message),
        { startImmediately: true }
      );
      updates.handleRunelinkUpdate({
        type: "message_upserted",
        data: tombstone(message),
      });
      assert.equal(composer.getComposer(channelKey).editing, null);
      assert.deepEqual(notices, []);
      requests[0].resolve({
        type: "messages_delete",
        data: tombstone(message),
      });
      yield* Fiber.join(deleting);

      edit(other);
      updates.handleRunelinkUpdate({
        type: "message_upserted",
        data: tombstone(other),
      });
      assert.equal(composer.getComposer(channelKey).editing, null);
      assert.equal(composer.getComposer(channelKey).focusedInput, "draft");
      assert.deepEqual(notices, ["The message you were editing was deleted."]);
    }).pipe(Effect.provideService(sessionTag, session))
);

const bob = {
  name: "bob",
  host: peer,
  display_name: null,
  role: "user" as const,
  created_at: "2026-11-01T12:00:00Z",
  updated_at: "2026-11-01T12:00:00Z",
  synced_at: null,
};

// Deletions are timed by when this client learns of them
const deletedAt = "2026-11-20T12:00:00Z";

function authorsOf(id: string) {
  return users
    .withoutDeletedAuthors(
      registry.get(users.usersAtom).deletedUntilByRefKey,
      getMessageState().messagesByTextChannelKey[textChannelKey(id)] ?? []
    )
    .map((loaded) => loaded.author);
}

it.effect("a user's new name and deletion show in every loaded history", () =>
  Effect.gen(function* () {
    const other = fixtures.uuid(103);
    for (const [index, id] of [channel, other].entries()) {
      const pending = yield* Effect.forkScoped(fetchMessages(id), {
        startImmediately: true,
      });
      reply(requests[index], [
        {
          ...message,
          text_channel_id: fixtures.textChannelId(id),
          author: bob,
        },
      ]);
      yield* Fiber.join(pending);
    }

    const shownName = () =>
      users.userName(registry.get(users.usersAtom).userByRefKey, bob);
    assert.equal(shownName(), "bob");
    const updated = {
      ...bob,
      display_name: "Bob K",
      updated_at: "2026-11-02T12:00:00Z",
    };
    updates.handleRunelinkUpdate({ type: "user_upserted", data: updated });
    // An older copy, such as in a message sent meanwhile, changes nothing
    updates.handleRunelinkUpdate({ type: "user_upserted", data: bob });
    users.cacheUsers([bob]);
    assert.equal(shownName(), "Bob K");

    vi.setSystemTime(deletedAt);
    updates.handleRunelinkUpdate({
      type: "user_deleted",
      data: { user_ref: { name: bob.name, host: bob.host } },
    });
    assert.deepEqual(authorsOf(channel), [null]);
    assert.deepEqual(authorsOf(other), [null]);

    // A new account with the same name, once the host releases the name an
    // hour later, doesn't take over the deleted account's messages
    const sentAt = "2026-11-20T13:05:00Z";
    const newBob = { ...bob, created_at: sentAt, updated_at: sentAt };
    updates.handleRunelinkUpdate({
      type: "message_upserted",
      data: {
        ...message,
        id: fixtures.messageId(fixtures.uuid(104)),
        author: newBob,
        created_at: sentAt,
        updated_at: sentAt,
      },
    });
    assert.deepEqual(authorsOf(channel), [null, newBob]);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "a history loading when its author is deleted can't restore them",
  () =>
    Effect.gen(function* () {
      const pending = yield* Effect.forkScoped(fetchMessages(channel), {
        startImmediately: true,
      });
      vi.setSystemTime(deletedAt);
      updates.handleRunelinkUpdate({
        type: "user_deleted",
        data: { user_ref: { name: bob.name, host: bob.host } },
      });
      // Sent just before the deletion by a host whose clock is ahead
      const sentAt = "2026-11-20T12:10:00Z";
      reply(requests[0], [
        { ...message, author: bob, created_at: sentAt, updated_at: sentAt },
      ]);
      yield* Fiber.join(pending);
      assert.deepEqual(authorsOf(channel), [null]);
      assert.deepEqual(registry.get(users.usersAtom).userByRefKey, {});
    }).pipe(Effect.provideService(sessionTag, session))
);

function pagedMessage(index: number) {
  return fixtures.activeMessage({
    ...message,
    id: fixtures.uuid(200 + index),
    created_at: `2026-11-10T12:0${index}:00Z`,
    updated_at: `2026-11-10T12:0${index}:00Z`,
  });
}

it.effect(
  "opening loads the page before the latest once, starting before its oldest message",
  () =>
    Effect.gen(function* () {
      const textChannelRef = {
        host: peer,
        id: fixtures.textChannelId(channel),
      };
      const [first, second, third] = [1, 2, 3].map(pagedMessage);
      const opening = yield* Effect.forkScoped(
        messages.loadOpenedMessages(textChannelRef),
        { startImmediately: true }
      );
      // Hovering the channel meanwhile shares the same loads
      const hovering = yield* Effect.forkScoped(
        messages.loadOpenedMessages(textChannelRef),
        { startImmediately: true }
      );
      assert.equal(requests.length, 1);
      assert.equal(pageBefore(requests[0]), undefined);
      reply(requests[0], [third, second], true);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.equal(requests.length, 2);
      assert.equal(pageBefore(requests[1]), second.id);
      reply(requests[1], [first]);
      yield* Fiber.join(opening);
      yield* Fiber.join(hovering);
      const key = textChannelKey(channel);
      assert.deepEqual(getMessageState().messagesByTextChannelKey[key], [
        first,
        second,
        third,
      ]);
      assert.deepEqual(getMessageState().windowByTextChannelKey[key], {
        before: null,
        after: null,
        olderPageCount: 1,
        olderError: null,
        newerError: null,
      });
      // Nothing more to load
      yield* messages.loadOpenedMessages(textChannelRef);
      yield* messages.fetchOlderMessages(textChannelRef);
      assert.equal(requests.length, 2);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("a failed older page keeps its place to retry", () =>
  Effect.gen(function* () {
    const textChannelRef = { host: peer, id: fixtures.textChannelId(channel) };
    const [second, third] = [2, 3].map(pagedMessage);
    const latest = yield* Effect.forkScoped(fetchMessages(channel), {
      startImmediately: true,
    });
    reply(requests[0], [third, second], true);
    yield* Fiber.join(latest);
    const older = yield* Effect.forkScoped(
      messages.fetchOlderMessages(textChannelRef),
      { startImmediately: true }
    );
    requests[1].reject(new NotConnectedError());
    yield* older.pipe(Fiber.join, Effect.flip);
    const key = textChannelKey(channel);
    assert.deepEqual(getMessageState().windowByTextChannelKey[key], {
      before: second.id,
      after: null,
      olderPageCount: 0,
      olderError: "You're not connected. Try again once you're connected.",
      newerError: null,
    });
    const retry = yield* Effect.forkScoped(
      messages.fetchOlderMessages(textChannelRef),
      { startImmediately: true }
    );
    assert.equal(pageBefore(requests[2]), second.id);
    // An empty page has nothing before it to ask for.
    reply(requests[2], [], true);
    yield* Fiber.join(retry);
    assert.equal(getMessageState().windowByTextChannelKey[key]?.before, null);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("an older page that ends at its own cursor stops paging", () =>
  Effect.gen(function* () {
    const textChannelRef = { host: peer, id: fixtures.textChannelId(channel) };
    const [second, third] = [2, 3].map(pagedMessage);
    const latest = yield* Effect.forkScoped(fetchMessages(channel), {
      startImmediately: true,
    });
    reply(requests[0], [third, second], true);
    yield* Fiber.join(latest);
    const older = yield* Effect.forkScoped(
      messages.fetchOlderMessages(textChannelRef),
      { startImmediately: true }
    );
    // Paging from it again would ask for the same page forever.
    reply(requests[1], [second], true);
    yield* Fiber.join(older);
    assert.equal(
      getMessageState().windowByTextChannelKey[textChannelKey(channel)]?.before,
      null
    );
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("an older page that lands can ask for the next one at once", () =>
  Effect.gen(function* () {
    const textChannelRef = { host: peer, id: fixtures.textChannelId(channel) };
    const [first, second, third] = [1, 2, 3].map(pagedMessage);
    const latest = yield* Effect.forkScoped(fetchMessages(channel), {
      startImmediately: true,
    });
    reply(requests[0], [third], true);
    yield* Fiber.join(latest);
    const older = yield* Effect.forkScoped(
      messages.fetchOlderMessages(textChannelRef),
      { startImmediately: true }
    );
    // Such as the pane, which renders once the page is stored
    const services =
      yield* Effect.context<RunelinkSessionModule.RunelinkSession>();
    let hasAsked = false;
    const unsubscribe = registry.subscribe(messages.messagesAtom, (state) => {
      const pageCount =
        state.windowByTextChannelKey[textChannelKey(channel)]?.olderPageCount;
      if (pageCount === 1 && !hasAsked) {
        hasAsked = true;
        Effect.runForkWith(services)(
          messages.fetchOlderMessages(textChannelRef)
        );
      }
    });
    reply(requests[1], [second], true);
    yield* Fiber.join(older);
    unsubscribe();
    assert.equal(pageBefore(requests[2]), second.id);
    reply(requests[2], [first]);
  }).pipe(Effect.provideService(sessionTag, session))
);

function liveEdit(target: ActiveMessage) {
  return {
    ...target,
    body: "edited",
    edited_at: "2026-11-10T13:00:00Z",
    updated_at: "2026-11-10T13:00:00Z",
  };
}

it.effect(
  "live updates of messages older than the loaded pages are kept for their page",
  () =>
    Effect.gen(function* () {
      const [first, second, third, fourth] = [1, 2, 3, 4].map(pagedMessage);
      const latest = yield* Effect.forkScoped(fetchMessages(channel), {
        startImmediately: true,
      });
      reply(requests[0], [third, second], true);
      yield* Fiber.join(latest);
      for (const data of [liveEdit(first), liveEdit(second), fourth]) {
        updates.handleRunelinkUpdate({ type: "message_upserted", data });
      }
      const key = textChannelKey(channel);
      const loaded = getMessageState().messagesByTextChannelKey[key];
      assert.deepEqual(loaded, [
        liveEdit(first),
        liveEdit(second),
        third,
        fourth,
      ]);
      assert.deepEqual(
        messages.windowMessages(
          loaded,
          getMessageState().windowByTextChannelKey[key]
        ),
        [liveEdit(second), third, fourth]
      );
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "fetching other channels leaves the navigation prefetch for its channel",
  () =>
    Effect.gen(function* () {
      remember();
      yield* startPrefetch(account, route);
      // Such as a sidebar row shown before the opened channel loads
      const other = yield* Effect.forkScoped(fetchMessages(otherTextId), {
        startImmediately: true,
      });
      const selected = yield* Effect.forkScoped(fetchMessages(textId), {
        startImmediately: true,
      });
      assert.equal(requests.length, 2);
      reply(requests[0], [hintedMessage]);
      reply(requests[1], []);
      yield* Fiber.join(other);
      yield* Fiber.join(selected);
      assert.deepEqual(
        getMessageState().messagesByTextChannelKey[textChannelKey(textId)],
        [hintedMessage]
      );
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("loads of a removed channel leave its next loads alone", () =>
  Effect.gen(function* () {
    const textChannelRef = { host: peer, id: fixtures.textChannelId(channel) };
    const key = textChannelKey(channel);
    const [first, second, third] = [1, 2, 3].map(pagedMessage);
    const latest = yield* Effect.forkScoped(fetchMessages(channel), {
      startImmediately: true,
    });
    reply(requests[0], [third, second], true);
    yield* Fiber.join(latest);
    const staleOlder = yield* Effect.forkScoped(
      messages.fetchOlderMessages(textChannelRef),
      { startImmediately: true }
    );
    // Such as leaving the server and joining it again
    messages.removeTextChannelState([key]);
    const reloaded = yield* Effect.forkScoped(fetchMessages(channel), {
      startImmediately: true,
    });
    reply(requests[2], [third, second], true);
    yield* Fiber.join(reloaded);
    // From the same oldest message as the load it replaces
    const older = yield* Effect.forkScoped(
      messages.fetchOlderMessages(textChannelRef),
      { startImmediately: true }
    );
    assert.equal(requests.length, 4);
    assert.equal(pageBefore(requests[3]), second.id);
    reply(requests[1], [first]);
    yield* Fiber.join(staleOlder);
    assert.deepEqual(getMessageState().messagesByTextChannelKey[key], [
      second,
      third,
    ]);
    assert.equal(
      getMessageState().windowByTextChannelKey[key]?.olderPageCount,
      0
    );
    reply(requests[3], [first]);
    yield* Fiber.join(older);
    assert.deepEqual(getMessageState().windowByTextChannelKey[key], {
      before: null,
      after: null,
      olderPageCount: 1,
      olderError: null,
      newerError: null,
    });
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("an older page that lands after a reset is dropped", () =>
  Effect.gen(function* () {
    const textChannelRef = { host: peer, id: fixtures.textChannelId(channel) };
    const [first, second, third] = [1, 2, 3].map(pagedMessage);
    const latest = yield* Effect.forkScoped(fetchMessages(channel), {
      startImmediately: true,
    });
    reply(requests[0], [third, second], true);
    yield* Fiber.join(latest);
    const older = yield* Effect.forkScoped(
      messages.fetchOlderMessages(textChannelRef),
      { startImmediately: true }
    );
    // Such as switching accounts
    messages.resetMessages();
    reply(requests[1], [first]);
    yield* Fiber.join(older);
    assert.deepEqual(getMessageState().messagesByTextChannelKey, {});
    assert.deepEqual(getMessageState().windowByTextChannelKey, {});
  }).pipe(Effect.provideService(sessionTag, session))
);

// The cursor a page request was sent with
function pageCursor(
  { request }: PendingRequest,
  cursor: "before" | "after" | "around"
) {
  assert.ok(request.type === "messages_get_by_text_channel");
  return request.data[cursor];
}

// Replies with a page of messages, newest first, with more on either side
function replyPage(
  request: PendingRequest,
  history: readonly Message[],
  more: { before: boolean; after: boolean }
) {
  request.resolve({
    type: "messages_get_by_text_channel",
    data: {
      messages: history,
      has_more_before: more.before,
      has_more_after: more.after,
      ...noAssetUrls,
    },
  });
}

const channelRef = { host: peer, id: fixtures.textChannelId(channel) };
const channelKey = textChannelKey(channel);

function shownMessages() {
  const state = getMessageState();
  return messages.windowMessages(
    state.messagesByTextChannelKey[channelKey] ?? [],
    state.windowByTextChannelKey[channelKey]
  );
}

// Opens the test channel with its latest messages, newest first, and more
// before them
const openChannel = Effect.fn("Test.openChannel")(function* (
  latest: readonly Message[]
) {
  const opening = yield* Effect.forkScoped(fetchMessages(channel), {
    startImmediately: true,
  });
  reply(requests[0], latest, true);
  yield* Fiber.join(opening);
});

const startJump = (target: MessageId | null) =>
  Effect.forkScoped(messages.jumpToMessage(channelRef, target), {
    startImmediately: true,
  });

it.effect(
  "a jump moves the window to a message, and newer pages bring it back to the newest",
  () =>
    Effect.gen(function* () {
      const [first, second, third, fourth, fifth, sixth, seventh] = [
        1, 2, 3, 4, 5, 6, 7,
      ].map(pagedMessage);
      yield* openChannel([sixth, fifth]);
      const jump = yield* startJump(second.id);
      assert.deepEqual(getMessageState().jumpByTextChannelKey[channelKey], {
        target: second.id,
      });
      // The window stays until the page lands.
      assert.deepEqual(shownMessages(), [fifth, sixth]);
      assert.equal(pageCursor(requests[1], "around"), second.id);
      replyPage(requests[1], [third, second, first], {
        before: false,
        after: true,
      });
      yield* Fiber.join(jump);
      // The messages it moved away from are unloaded.
      assert.deepEqual(getMessageState().messagesByTextChannelKey[channelKey], [
        first,
        second,
        third,
      ]);
      assert.equal(
        getMessageState().jumpByTextChannelKey[channelKey],
        undefined
      );

      // A message received meanwhile waits for the window to reach it.
      updates.handleRunelinkUpdate({ type: "message_upserted", data: seventh });
      assert.deepEqual(shownMessages(), [first, second, third]);
      const newer = yield* Effect.forkScoped(
        messages.fetchNewerMessages(channelRef),
        { startImmediately: true }
      );
      assert.equal(pageCursor(requests[2], "after"), third.id);
      replyPage(requests[2], [sixth, fifth, fourth], {
        before: true,
        after: false,
      });
      yield* Fiber.join(newer);
      assert.deepEqual(shownMessages(), [
        first,
        second,
        third,
        fourth,
        fifth,
        sixth,
        seventh,
      ]);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "a later jump supersedes one still loading, and the reader follows the newest messages once there",
  () =>
    Effect.gen(function* () {
      const scroll = yield* Effect.promise(
        () => import("../src/lib/message-scroll-store.ts")
      );
      const [first, second, third] = [1, 2, 3].map(pagedMessage);
      yield* openChannel([third]);
      scroll.setScrollPosition(channelKey, { messageId: third.id, offset: 0 });
      const toOldest = yield* startJump(first.id);
      const toNewest = yield* startJump(null);
      assert.equal(pageCursor(requests[2], "around"), undefined);
      replyPage(requests[2], [third, second], { before: true, after: false });
      yield* Fiber.join(toNewest);
      replyPage(requests[1], [second, first], { before: false, after: true });
      yield* Fiber.join(toOldest);
      assert.deepEqual(shownMessages(), [second, third]);
      assert.equal(
        getMessageState().jumpByTextChannelKey[channelKey],
        undefined
      );
      assert.equal(registry.get(scroll.messageScrollAtom)[channelKey], null);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "a jump that fails or finds no such message leaves the window where it was",
  () =>
    Effect.gen(function* () {
      const [first, second, third] = [1, 2, 3].map(pagedMessage);
      yield* openChannel([third]);
      const window = getMessageState().windowByTextChannelKey[channelKey];
      const failures: [(request: PendingRequest) => void, string][] = [
        [
          (request) => {
            request.reject(
              new RunelinkBadRequestError({
                hostMessage: "The `around` message isn't in the text channel",
                details: null,
              })
            );
          },
          "The linked message could not be found.",
        ],
        // Such as from a host that pages from the newest instead
        [
          (request) => {
            replyPage(request, [third, second], { before: true, after: false });
          },
          "The linked message could not be found.",
        ],
        [
          (request) => {
            replyPage(request, [second, tombstone(first)], {
              before: false,
              after: true,
            });
          },
          "The linked message has been deleted.",
        ],
      ];
      for (const [settle, expected] of failures) {
        const jump = yield* startJump(first.id);
        const request = requests.at(-1);
        assert.ok(request !== undefined);
        settle(request);
        const error = yield* Fiber.join(jump);
        assert.equal(error, expected);
        assert.deepEqual(shownMessages(), [third]);
        assert.equal(
          getMessageState().windowByTextChannelKey[channelKey],
          window
        );
        assert.equal(
          getMessageState().jumpByTextChannelKey[channelKey],
          undefined
        );
      }
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "cancelling a jump to a message drops its page, but a jump to the newest goes on",
  () =>
    Effect.gen(function* () {
      const [first, second, third] = [1, 2, 3].map(pagedMessage);
      yield* openChannel([third]);
      const toMessage = yield* startJump(first.id);
      messages.cancelJumpToMessage(channelRef);
      assert.equal(
        getMessageState().jumpByTextChannelKey[channelKey],
        undefined
      );
      replyPage(requests[1], [second, first], { before: false, after: true });
      yield* Fiber.join(toMessage);
      assert.deepEqual(shownMessages(), [third]);

      const toNewest = yield* startJump(null);
      messages.cancelJumpToMessage(channelRef);
      assert.deepEqual(getMessageState().jumpByTextChannelKey[channelKey], {
        target: null,
      });
      replyPage(requests[2], [third, second], { before: true, after: false });
      yield* Fiber.join(toNewest);
      assert.deepEqual(shownMessages(), [second, third]);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect(
  "messages far from the reader unload once the reader stays put, dropping pages on their way",
  () =>
    Effect.gen(function* () {
      const [first, second, third, fourth, fifth] = [1, 2, 3, 4, 5].map(
        pagedMessage
      );
      yield* openChannel([fifth, fourth, third, second]);
      const older = yield* Effect.forkScoped(
        messages.fetchOlderMessages(channelRef),
        { startImmediately: true }
      );

      vi.useFakeTimers();
      messages.noteMessagesInView(
        channelRef,
        { oldest: third.id, newest: third.id },
        true
      );
      vi.advanceTimersByTime(messages.MESSAGE_UNLOAD_DELAY_MS - 1);
      // The reader moving restarts the wait, but messages loading or arriving
      // only change what's kept.
      messages.noteMessagesInView(
        channelRef,
        { oldest: third.id, newest: fourth.id },
        true
      );
      vi.advanceTimersByTime(messages.MESSAGE_UNLOAD_DELAY_MS - 1);
      messages.noteMessagesInView(
        channelRef,
        { oldest: third.id, newest: null },
        false
      );
      assert.deepEqual(shownMessages(), [second, third, fourth, fifth]);
      vi.advanceTimersByTime(1);
      assert.deepEqual(getMessageState().messagesByTextChannelKey[channelKey], [
        third,
        fourth,
        fifth,
      ]);
      assert.equal(
        getMessageState().windowByTextChannelKey[channelKey]?.before,
        third.id
      );

      // The older page was asked for beside a message that's now unloaded.
      reply(requests[1], [first]);
      yield* Fiber.join(older);
      assert.deepEqual(shownMessages(), [third, fourth, fifth]);
    }).pipe(Effect.provideService(sessionTag, session))
);

function reconnect() {
  for (const status of ["reconnecting", "connected"] as const) {
    registry.update(connection, (state) => ({ ...state, status }));
  }
}

it.effect("messages missed while disconnected load on fetching again", () =>
  Effect.gen(function* () {
    const [first, second, third, fourth] = [1, 2, 3, 4].map(pagedMessage);
    const load = Effect.fnUntraced(function* (
      fetch: ReturnType<typeof fetchMessages>,
      history: readonly Message[],
      before: boolean
    ) {
      requests.length = 0;
      const loading = yield* Effect.forkScoped(fetch, {
        startImmediately: true,
      });
      replyPage(requests[0], history, { before, after: false });
      yield* Fiber.join(loading);
    });
    yield* load(fetchMessages(channel), [first], false);
    reconnect();
    yield* load(fetchMessages(channel), [second, first], false);
    assert.deepEqual(shownMessages(), [first, second]);

    // More than a page is missing, so the newer pages fill the gap
    reconnect();
    yield* load(fetchMessages(channel), [fourth], true);
    assert.deepEqual(shownMessages(), [first, second]);
    yield* load(messages.fetchNewerMessages(channelRef), [fourth, third], true);
    assert.deepEqual(shownMessages(), [first, second, third, fourth]);

    // Failing shows an error where the newer messages would be
    reconnect();
    requests.length = 0;
    const failing = yield* Effect.forkScoped(
      Effect.ignore(fetchMessages(channel)),
      { startImmediately: true }
    );
    requests[0].reject(new NotConnectedError());
    yield* Fiber.join(failing);
    const window = getMessageState().windowByTextChannelKey[channelKey];
    assert.equal(window.after, fourth.id);
    assert.notEqual(window.newerError, null);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect.each(["loads", "was deleted", "fails to load"])(
  "a message that a retry finds already sent, which %s, counts as sent once loaded",
  (outcome) =>
    Effect.gen(function* () {
      requests.length = 0;
      const sent = outcome === "was deleted" ? tombstone(message) : message;
      const retry = yield* Effect.forkScoped(
        messages.createMessage(channelRef, {
          author: fixtures.userRef({ name: "alice", host: peer }),
          body: message.body,
        }),
        { startImmediately: true }
      );
      const messageRef = { host: peer, id: message.id };
      requests[0].reject(
        new RunelinkDuplicateMessageError({
          messageRef,
          hostMessage: "Already sent",
          details: null,
        })
      );
      yield* Effect.yieldNow;
      assert.deepEqual(requests[1].request, {
        type: "messages_get_by_id",
        data: { message_ref: messageRef, allow_deferred_asset_urls: true },
      });
      if (outcome === "fails to load") {
        const error = new NotConnectedError();
        requests[1].reject(error);
        const failure = yield* retry.pipe(Fiber.join, Effect.flip);
        assert.equal(failure, error);
        return;
      }
      requests[1].resolve({
        type: "messages_get_by_id",
        data: { ...sent, ...noAssetUrls },
      });
      yield* Fiber.join(retry);
      assert.deepEqual(getMessageState().messagesByTextChannelKey[channelKey], [
        sent,
      ]);
    }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("only a retry of the same message keeps its idempotency key", () =>
  Effect.gen(function* () {
    const composer = yield* Effect.promise(
      () => import("../src/lib/message-composer-store.ts")
    );
    const { nextAttempt } = composer;
    const type = (draft: string) => {
      const end = draft.length;
      composer.updateDraft(channelKey, draft, {
        start: end,
        end,
        direction: "none",
      });
    };
    const lastAttempt = () => composer.getComposer(channelKey).attempt;
    const replying = { kind: "reply", message } as const;
    const files = [new File(["text"], "notes.txt")];
    type("hello");
    const first = nextAttempt(lastAttempt(), "hello", files, replying);
    composer.updateComposer(channelKey, (state) => ({
      ...state,
      attempt: first,
    }));

    // Edited and changed back
    type("hello!");
    type("hello ");
    assert.equal(
      nextAttempt(lastAttempt(), "hello", files, { ...replying }),
      first
    );

    for (const [body, sentFiles, target] of [
      ["hello!", files, replying],
      ["hello", [], replying],
      ["hello", files, null],
      ["hello", files, { ...replying, kind: "thread" }],
      ["hello", files, { ...replying, message: pagedMessage(1) }],
    ] as const) {
      assert.notEqual(
        nextAttempt(lastAttempt(), body, sentFiles, target).key,
        first.key
      );
    }

    // Given up, so the same text written later is another message
    type("");
    type("hello");
    assert.notEqual(
      nextAttempt(lastAttempt(), "hello", files, replying).key,
      first.key
    );

    // Unless it is still sent with files, which need no text
    const filesOnly = nextAttempt(null, "", files, null);
    composer.updateComposer(channelKey, (state) => ({
      ...state,
      files,
      attempt: filesOnly,
    }));
    type("");
    assert.equal(nextAttempt(lastAttempt(), "", files, null), filesOnly);
  })
);
