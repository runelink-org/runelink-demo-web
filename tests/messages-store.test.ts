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
import { RunelinkProtocolError, resourceKey } from "@runelink/sdk";
import type {
  ActiveMessage,
  Host,
  Message,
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
    ({ NotConnectedError } = session$);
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
  return hints.startChannelNavigationPrefetch(account, route, cachedMessages);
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
    data: { messages: history, has_more: hasMore },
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
      textChannelKey(channel) in getMessageState().olderByTextChannelKey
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
        textChannelKey(channel) in getMessageState().olderByTextChannelKey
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
    | { id: string; kind: "text"; text_channel_id: string }
    | { id: string; kind: "category" }
  )[]
) {
  const fields = {
    title: "Test",
    description: null,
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
  channels: (
    | { id: string; kind: "text"; text_channel_id: string }
    | { id: string; kind: "category" }
  )[] = [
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
        textChannelKey(textId) in getMessageState().olderByTextChannelKey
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
          getMessageState().olderByTextChannelKey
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
  role: "user" as const,
  created_at: "2026-11-01T12:00:00Z",
  updated_at: "2026-11-01T12:00:00Z",
  synced_at: null,
};

// Deletions are timed by when this client learns of them
const deletedAt = "2026-11-20T12:00:00Z";

function authorsOf(id: string) {
  return users
    .withCurrentAuthors(
      registry.get(users.usersAtom),
      getMessageState().messagesByTextChannelKey[textChannelKey(id)] ?? []
    )
    .map((loaded) => loaded.author);
}

it.effect("authors follow the users cache in every loaded history", () =>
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

    const updated = { ...bob, updated_at: "2026-11-02T12:00:00Z" };
    updates.handleRunelinkUpdate({ type: "user_upserted", data: updated });
    assert.deepEqual(authorsOf(channel), [updated]);
    assert.deepEqual(authorsOf(other), [updated]);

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
      assert.deepEqual(getMessageState().olderByTextChannelKey[key], {
        before: null,
        pageCount: 2,
        error: null,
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
    assert.deepEqual(getMessageState().olderByTextChannelKey[key], {
      before: second.id,
      pageCount: 1,
      error: "You're not connected. Try again once you're connected.",
    });
    const retry = yield* Effect.forkScoped(
      messages.fetchOlderMessages(textChannelRef),
      { startImmediately: true }
    );
    assert.equal(pageBefore(requests[2]), second.id);
    // An empty page has nothing before it to ask for.
    reply(requests[2], [], true);
    yield* Fiber.join(retry);
    assert.equal(getMessageState().olderByTextChannelKey[key]?.before, null);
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
      getMessageState().olderByTextChannelKey[textChannelKey(channel)]?.before,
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
        state.olderByTextChannelKey[textChannelKey(channel)]?.pageCount;
      if (pageCount === 2 && !hasAsked) {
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
        messages.pagedMessages(
          loaded,
          getMessageState().olderByTextChannelKey[key]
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
    assert.equal(getMessageState().olderByTextChannelKey[key]?.pageCount, 1);
    reply(requests[3], [first]);
    yield* Fiber.join(older);
    assert.deepEqual(getMessageState().olderByTextChannelKey[key], {
      before: null,
      pageCount: 2,
      error: null,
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
    assert.deepEqual(getMessageState().olderByTextChannelKey, {});
  }).pipe(Effect.provideService(sessionTag, session))
);
