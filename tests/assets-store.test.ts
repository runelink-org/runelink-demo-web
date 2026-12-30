import type * as AssetsStoreModule from "../src/lib/assets-store.ts";
import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import { AssetIdSchema } from "@runelink/sdk";
import type { AssetId, Message } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";
import type { PendingRequest } from "./session-fixture.ts";

let assets: typeof AssetsStoreModule;
let getState: typeof AtomRegistryModule.getState;
let sessionTag: typeof RunelinkSessionModule.RunelinkSession;
const requests: PendingRequest[] = [];
const session = controlledSession(requests);

const channel = {
  host: fixtures.host("a.example"),
  id: fixtures.textChannelId(fixtures.uuid(1)),
};
const files = [new File(["first"], "a.txt"), new File(["second"], "b.txt")];
const assetId = (n: number) =>
  Schema.decodeSync(AssetIdSchema)(fixtures.uuid(n));

const message = (attachments: readonly AssetId[]) =>
  fixtures.message({
    id: fixtures.uuid(2),
    host: channel.host,
    text_channel_id: channel.id,
    author: null,
    reply_to: null,
    reply_preview: null,
    thread_id: null,
    body: "",
    attachments: attachments.map((id) => ({
      id,
      name: "file",
      content_type: "text/plain",
      size: 1,
    })),
    deleted_at: null,
    edited_at: null,
    created_at: "2026-12-27T00:00:00Z",
    updated_at: "2026-12-27T00:00:00Z",
  });

// What the host does with each uploaded file
const receive = vi.fn<(url: string) => Promise<Response>>();

// Lets the other fibers run
const flush = TestClock.adjust(0);

// Replies to every request until none are left, giving the nth created asset
// the nth ID from 10, and returns their types.
const replyToAll = Effect.gen(function* () {
  const types: string[] = [];
  let created = 0;
  yield* flush;
  while (requests.length > 0) {
    for (const { request, resolve } of requests.splice(0)) {
      types.push(request.type);
      if (request.type === "assets_create") {
        const id = assetId(10 + created);
        resolve({
          type: "assets_create",
          data: {
            asset: { id, ...request.data.new_asset },
            url: `https://a.example/${created}`,
            expires_at: "2026-12-27T00:00:00Z",
          },
        });
        created += 1;
      } else if (request.type === "assets_complete") {
        resolve({
          type: "assets_complete",
          data: {
            id: request.data.asset_ref.id,
            name: "file",
            content_type: "text/plain",
            size: 1,
          },
        });
      } else if (request.type === "assets_delete") {
        resolve({ type: "assets_delete" });
      } else {
        assert.fail(`Unexpected ${request.type}`);
      }
    }
    yield* flush;
  }
  return types;
});

beforeAll(() =>
  Effect.gen(function* () {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubGlobal("window", {
      location: { protocol: "http:" },
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    vi.stubGlobal("fetch", receive);
    assets = yield* Effect.promise(() => import("../src/lib/assets-store.ts"));
    ({ getState } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    ({ RunelinkSession: sessionTag } = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    ));
  })
);

afterAll(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

beforeEach(() => {
  requests.length = 0;
  receive.mockReset();
  receive.mockResolvedValue(new Response(null, { status: 204 }));
});

const sendFiles = (
  send: (attachments: readonly AssetId[]) => Effect.Effect<Message, string>
) =>
  assets
    .sendWithFiles(channel, files, send)
    .pipe(
      Effect.provideService(sessionTag, session),
      Effect.exit,
      Effect.forkChild
    );

// Replies to every request, and returns how many were to delete an upload
const repliedDeletes = Effect.map(
  replyToAll,
  (types) => types.filter((type) => type === "assets_delete").length
);

it.effect("files are attached in the order they were chosen", () =>
  Effect.gen(function* () {
    let attached: readonly AssetId[] = [];
    yield* sendFiles((ids) =>
      Effect.sync(() => {
        attached = ids;
        return message(ids);
      })
    );
    const deletes = yield* repliedDeletes;
    assert.equal(deletes, 0);
    assert.deepEqual(attached, [assetId(10), assetId(11)]);
  })
);

it.effect("uploads are deleted when one of them fails", () =>
  Effect.gen(function* () {
    receive.mockResolvedValue(new Response(null, { status: 507 }));
    const sending = yield* sendFiles(() => Effect.die("Sent without a file"));
    yield* flush;
    // The first file fails while the second one's reply is pending
    const slow = requests.splice(1);
    assert.equal(slow.length, 1);
    const earlyDeletes = yield* repliedDeletes;
    assert.equal(earlyDeletes, 0);
    requests.push(...slow);
    const deletes = yield* repliedDeletes;
    assert.equal(deletes, 2);
    const exit = yield* Fiber.join(sending);
    assert.ok(Exit.isFailure(exit));
  })
);

it.effect.each([
  {
    title: "a refused file says why",
    response: () =>
      Response.json(
        {
          error: "The host is out of space for files",
          code: "conflict",
          details: null,
        },
        { status: 409 }
      ),
    reason: "The host is out of space for files",
  },
  {
    title: "a file that couldn't be stored has a general reason",
    response: () => new Response("Bad gateway", { status: 502 }),
    reason: "The host couldn't store it. Try again later.",
  },
])("$title", ({ response, reason }) =>
  Effect.gen(function* () {
    receive.mockImplementation(() => Promise.resolve(response()));
    const sending = yield* sendFiles(() => Effect.die("Sent without a file"));
    yield* replyToAll;
    const error = yield* Fiber.join(sending).pipe(Effect.flatten, Effect.flip);
    assert.ok(typeof error !== "string" && error._tag === "FileUploadError");
    assert.equal(error.reason, reason);
  })
);

it.effect("uploads are deleted when the message can't be sent", () =>
  Effect.gen(function* () {
    yield* sendFiles(() => Effect.fail("refused"));
    const deletes = yield* repliedDeletes;
    assert.equal(deletes, 2);
  })
);

it.effect("a retry's uploads are deleted when it was sent before", () =>
  Effect.gen(function* () {
    yield* sendFiles(() => Effect.succeed(message([assetId(20), assetId(21)])));
    const deletes = yield* repliedDeletes;
    assert.equal(deletes, 2);
  })
);

const urlRequests = () =>
  requests.filter(({ request }) => request.type === "assets_get_urls").length;

const START = Date.parse("2026-12-31T00:00:00Z");
const MINUTE = 60_000;

const assetUrl = (n: number, url: string, expiresAt: number) => ({
  asset_id: assetId(n),
  url,
  expires_at: new Date(expiresAt).toISOString(),
});

it.effect("images use the URLs that come with their messages", () =>
  Effect.gen(function* () {
    const { host } = channel;
    const assetRef = { host, id: assetId(20) };
    const shown = () =>
      assets.usableUrl(getState(assets.assetUrlsAtom), assetRef);
    const send = (url: string, expiresAt: number) => {
      assets.storeAssetUrls(host, {
        asset_urls: [assetUrl(20, url, expiresAt)],
        deferred_asset_urls: [],
      });
    };
    vi.setSystemTime(START);
    send("https://a.example/first", START + MINUTE);
    send("https://a.example/second", START + 5 * MINUTE);
    assert.equal(shown(), "https://a.example/first");

    // A clock that is ahead doesn't keep an image from being shown
    const ahead = { host, id: assetId(23) };
    assets.storeAssetUrls(host, {
      asset_urls: [assetUrl(23, "https://a.example/ahead", START - MINUTE)],
      deferred_asset_urls: [],
    });
    assert.equal(
      assets.usableUrl(getState(assets.assetUrlsAtom), ahead),
      "https://a.example/ahead"
    );

    // It expired before the image loaded, unlike the next one
    vi.setSystemTime(START + MINUTE);
    assert.equal(shown(), undefined);
    send("https://a.example/third", START + 2 * MINUTE);
    assets.keepAssetUrl(assetRef, "https://a.example/third");
    vi.setSystemTime(START + 2 * MINUTE);
    send("https://a.example/fourth", START + 3 * MINUTE);
    assert.equal(shown(), "https://a.example/third");
    yield* assets.loadAssetUrls(host, [assetRef.id]);
    assert.equal(urlRequests(), 0);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("promised URLs are only requested if they don't arrive", () =>
  Effect.gen(function* () {
    const { host } = channel;
    vi.setSystemTime(START);
    const promise = (n: number) => {
      assets.storeAssetUrls(host, {
        asset_urls: [],
        deferred_asset_urls: [assetId(n)],
      });
      return Effect.forkChild(assets.loadAssetUrls(host, [assetId(n)]), {
        startImmediately: true,
      });
    };
    const arrives = yield* promise(21);
    assets.storeAssetUrls(host, {
      asset_urls: [assetUrl(21, "https://a.example/file", START + 5 * MINUTE)],
      deferred_asset_urls: [],
    });
    yield* TestClock.adjust("5 seconds");
    yield* Fiber.join(arrives);

    // A promise that comes after its URL isn't waited for
    yield* Effect.flatMap(promise(21), Fiber.join);
    assert.equal(urlRequests(), 0);

    yield* promise(22);
    assert.equal(urlRequests(), 0);
    yield* TestClock.adjust("5 seconds");
    assert.equal(urlRequests(), 1);
  }).pipe(Effect.provideService(sessionTag, session))
);
