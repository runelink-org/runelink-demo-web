import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as ReactionsStoreModule from "../src/lib/reactions-store.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import { resourceKey } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as fixtures from "./fixtures.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let store: typeof ReactionsStoreModule;

const host = fixtures.host("a.example");
const ann = fixtures.userRef({ name: "ann", host: "a.example" });
const bo = fixtures.userRef({ name: "bo", host: "b.example" });
const id = fixtures.messageId(fixtures.uuid(1));
const key = resourceKey({ host, id });
const time = (n: number) => `2026-01-01T00:00:0${n}Z`;

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    authStore = yield* Effect.promise(() => import("../src/lib/auth-store.ts"));
    store = yield* Effect.promise(
      () => import("../src/lib/reactions-store.ts")
    );
  }).pipe(Effect.runPromise)
);

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  registry.set(authStore.authAtom, {
    ...registry.get(authStore.authAtom),
    config: { active_account: ann, accounts: [ann] },
  });
  registry.set(store.reactionsAtom, {});
});

type Counts = Record<string, number>;
const countsOf = (counts: Counts) =>
  Object.entries(counts).map(([emoji, count]) => ({ emoji, count }));

function reply(at: number, counts: Counts, own: string[]) {
  store.storeReactions([
    fixtures.message({
      id,
      host,
      text_channel_id: fixtures.uuid(2),
      author: null,
      reply_to: null,
      body: "hello",
      deleted_at: null,
      created_at: time(0),
      updated_at: time(0),
      reactions: { counts: countsOf(counts), own, updated_at: time(at) },
    }),
  ]);
}

function update(
  at: number,
  counts: Counts,
  changes: [typeof ann, string, boolean][]
) {
  store.applyReactionsUpdate({
    text_channel_ref: { host, id: fixtures.textChannelId(fixtures.uuid(2)) },
    messages: [
      {
        message_id: id,
        counts: countsOf(counts),
        updated_at: time(at),
        changes: changes.map(([user_ref, emoji, reacted]) => ({
          user_ref,
          emoji,
          reacted,
        })),
      },
    ],
  });
}

function shown() {
  const known = registry.get(store.reactionsAtom)[key];
  return {
    counts: Object.fromEntries(
      known?.counts.map(({ emoji, count }) => [emoji, count]) ?? []
    ),
    own: Object.entries(known?.own ?? {}).flatMap(([emoji, own]) =>
      own?.reacted === true ? [emoji] : []
    ),
  };
}

it("updates change the account's own reactions, such as from another client", () => {
  reply(1, { "👍": 1 }, ["👍"]);
  update(2, { "👍": 1, "🎉": 2 }, [
    [bo, "👍", true],
    [ann, "👍", false],
    [ann, "🎉", true],
    [bo, "🎉", true],
  ]);
  assert.deepEqual(shown(), { counts: { "👍": 1, "🎉": 2 }, own: ["🎉"] });
});

it("a page that was read before an update only adds the account's own", () => {
  update(2, { "👍": 1, "❤️": 1 }, [
    [bo, "❤️", true],
    [ann, "🎉", false],
  ]);
  reply(1, { "👍": 1, "🎉": 1 }, ["👍", "🎉"]);
  assert.deepEqual(shown(), { counts: { "👍": 1, "❤️": 1 }, own: ["👍"] });
});

it("older replies and updates can't bring back removed reactions", () => {
  reply(3, {}, []);
  reply(1, { "👍": 1 }, ["👍"]);
  update(2, { "👍": 1 }, [[ann, "👍", true]]);
  assert.deepEqual(shown(), { counts: {}, own: [] });
});

it("a later reply of the same time drops a deleted account's reactions", () => {
  reply(1, { "👍": 1 }, []);
  reply(1, {}, []);
  assert.deepEqual(shown(), { counts: {}, own: [] });
});

it("a page corrects the account's own after missed updates", () => {
  reply(1, { "👍": 1 }, ["👍"]);
  // Missed that the account took it back at 2
  update(4, { "🎉": 1 }, [[bo, "🎉", true]]);
  reply(3, {}, []);
  assert.deepEqual(shown(), { counts: { "🎉": 1 }, own: [] });
});

it("an emoji that no one uses anymore isn't the account's own", () => {
  reply(1, { "👍": 1 }, ["👍"]);
  update(3, { "❤️": 1 }, [[bo, "❤️", true]]);
  update(4, { "❤️": 1, "👍": 1 }, [[bo, "👍", true]]);
  assert.deepEqual(shown().own, []);
});

it("updates that arrive out of order still change the account's own", () => {
  reply(1, { "👍": 1 }, []);
  update(3, { "👍": 2, "🎉": 1 }, [[bo, "🎉", true]]);
  update(2, { "👍": 2 }, [[ann, "👍", true]]);
  assert.deepEqual(shown(), { counts: { "👍": 2, "🎉": 1 }, own: ["👍"] });
  // A page from between the two has it as well
  reply(1, { "👍": 1 }, []);
  update(4, { "👍": 1, "🎉": 1 }, [[ann, "👍", false]]);
  reply(2, { "👍": 2 }, ["👍"]);
  assert.deepEqual(shown(), { counts: { "👍": 1, "🎉": 1 }, own: [] });
});
