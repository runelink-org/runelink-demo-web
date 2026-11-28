import type * as TypingStoreModule from "../src/lib/typing-store.ts";
import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import { resourceKey } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as fixtures from "./fixtures.ts";

let typing: typeof TypingStoreModule;
let registry: typeof AtomRegistryModule.appAtomRegistry;
const peer = fixtures.host("peer.example");
const general = { host: peer, id: fixtures.textChannelId(fixtures.uuid(1)) };
const random = { host: peer, id: fixtures.textChannelId(fixtures.uuid(2)) };

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      location: { protocol: "http:" },
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    typing = yield* Effect.promise(() => import("../src/lib/typing-store.ts"));
  })
);

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  registry.set(typing.typingAtom, { userRefsByTextChannelKey: {} });
  registry.set(typing.accountTypingAtom, { typingByTextChannelKey: {} });
});

function typingIn(now: number) {
  return typing.selectTypingChannelRefs(
    registry.get(typing.accountTypingAtom),
    now
  );
}

it("typing lasts 30s after the last change to a draft", () => {
  typing.noteDraftChanged(general, "hi", 0);
  assert.deepEqual(typingIn(29_999), [general]);
  typing.noteDraftChanged(general, "hi there", 20_000);
  assert.deepEqual(typingIn(49_999), [general]);
  assert.deepEqual(typingIn(50_000), []);
});

it("clearing a draft ends typing 2s later, never later than before", () => {
  typing.noteDraftChanged(general, "hi", 0);
  typing.noteDraftChanged(general, "", 5000);
  assert.deepEqual(typingIn(6999), [general]);
  assert.deepEqual(typingIn(7000), []);
  typing.noteDraftChanged(random, "hi", 0);
  typing.noteDraftChanged(random, "", 29_000);
  assert.deepEqual(typingIn(29_999), [random]);
  assert.deepEqual(typingIn(30_000), []);
});

it("the latest channels are sent first", () => {
  typing.noteDraftChanged(general, "hi", 0);
  typing.noteDraftChanged(random, "hi", 1000);
  assert.deepEqual(typingIn(2000), [random, general]);
});

it("sending a message ends typing there", () => {
  typing.noteDraftChanged(general, "hi", 0);
  typing.noteDraftChanged(random, "hi", 0);
  typing.noteMessageSent(general);
  assert.deepEqual(typingIn(1), [random]);
});

it("forgetting ended typing keeps the rest and says when the next one ends", () => {
  typing.noteDraftChanged(general, "hi", 0);
  typing.noteDraftChanged(random, "hi", 10_000);
  assert.equal(typing.forgetEndedTyping(30_000), 40_000);
  assert.deepEqual(
    Object.keys(registry.get(typing.accountTypingAtom).typingByTextChannelKey),
    [resourceKey(random)]
  );
  assert.equal(typing.forgetEndedTyping(40_000), null);
});
