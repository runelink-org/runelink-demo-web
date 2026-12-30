import * as fixtures from "./fixtures.ts";
import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as ReadPositionsStoreModule from "../src/lib/read-positions-store.ts";
import type * as ServersStoreModule from "../src/lib/servers-store.ts";
import type * as ThreadStateModule from "../src/lib/thread-state.ts";
import type * as UnreadServersModule from "../src/lib/unread-servers.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, it, vi } from "@effect/vitest";
import { resourceKey } from "@runelink/sdk";
import * as Effect from "effect/Effect";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let readPositions: typeof ReadPositionsStoreModule;
let servers: typeof ServersStoreModule;
let threads: typeof ThreadStateModule;
let unreadServers: typeof UnreadServersModule;

const host = fixtures.host("a.example");
const at = "2026-12-30T12:00:00Z";
const server = fixtures.server({
  id: fixtures.uuid(1),
  host,
  title: "Server",
  description: null,
  visibility: "public",
  discoverable: true,
  created_at: at,
  updated_at: at,
});
const channel = (n: number, kind: "text" | "forum") =>
  fixtures.serverChannel({
    id: fixtures.uuid(n),
    host,
    server_id: server.id,
    kind,
    text_channel_id: fixtures.uuid(n + 100),
    title: `channel ${n}`,
    description: null,
    parent_channel_id: null,
    position: n,
    created_at: at,
    updated_at: at,
  });
const thread = (archivedAt: string | null) =>
  fixtures.thread({
    id: fixtures.uuid(10),
    host,
    server_id: server.id,
    parent_channel_id: fixtures.uuid(2),
    text_channel_id: fixtures.uuid(110),
    starter_message_id: fixtures.uuid(200),
    starter_preview: { author: null, body: "Starter", deleted_at: null },
    title: null,
    creator: null,
    archived_at: archivedAt,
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
    readPositions = yield* Effect.promise(
      () => import("../src/lib/read-positions-store.ts")
    );
    servers = yield* Effect.promise(
      () => import("../src/lib/servers-store.ts")
    );
    threads = yield* Effect.promise(() => import("../src/lib/thread-state.ts"));
    unreadServers = yield* Effect.promise(
      () => import("../src/lib/unread-servers.ts")
    );
  })
);

afterAll(() => {
  vi.unstubAllGlobals();
});

// Whether the server is unread with one unread text channel, which may be a
// thread's in channel `channelId`
function isUnread(textChannel: number, channelId: number | null, count = 1) {
  const ref = { host, id: fixtures.textChannelId(fixtures.uuid(textChannel)) };
  registry.update(readPositions.readPositionsAtom, (state) => ({
    ...state,
    isLoaded: true,
    summaryByTextChannelKey: {
      [resourceKey(ref)]: {
        text_channel_ref: ref,
        channel_id:
          channelId === null
            ? null
            : fixtures.serverChannelId(fixtures.uuid(channelId)),
        thread_id: null,
        read_marks: [],
        read_message: null,
        latest_message: null,
        unread_count: count,
      },
    },
  }));
  return registry
    .get(unreadServers.unreadServerKeysAtom)
    .has(resourceKey(server));
}

function setThread(archivedAt: string | null) {
  const listed = thread(archivedAt);
  registry.update(threads.threadsAtom, (state) => ({
    ...state,
    threadByKey: { [resourceKey(listed)]: listed },
  }));
}

it("a server is unread with its channels, forums' posts, and open threads", () => {
  registry.set(servers.serversAtom, {
    serverByKey: {},
    serverWithChannelsByKey: {
      [resourceKey(server)]: {
        server,
        channels: [channel(2, "text"), channel(3, "forum")],
      },
    },
  });

  assert.equal(isUnread(102, 2), true);
  assert.equal(isUnread(102, 2, 0), false);
  // A DM
  assert.equal(isUnread(150, null), false);
  // A post, which its forum rolls up
  assert.equal(isUnread(151, 3), true);

  // A thread that isn't loaded
  assert.equal(isUnread(110, 2), false);
  setThread(null);
  assert.equal(isUnread(110, 2), true);
  setThread(at);
  assert.equal(isUnread(110, 2), false);
});
