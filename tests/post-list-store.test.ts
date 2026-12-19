import type * as PostListStoreModule from "../src/lib/post-list-store.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as fixtures from "./fixtures.ts";

let postList: typeof PostListStoreModule;

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    postList = yield* Effect.promise(
      () => import("../src/lib/post-list-store.ts")
    );
  }).pipe(Effect.runPromise)
);

afterAll(() => {
  vi.unstubAllGlobals();
});

// The hosts' `thread_pages_sort_filter_and_continue` has the same rules
it("creator filters match the parts of names that hosts match", () => {
  const bo = fixtures.userRef({ name: "threads-bo", host: "peer.example" });
  const cases: [
    creator: string,
    matches: (string | null)[],
    exactMatches: (string | null)[],
  ][] = [
    ["S-Bo", [null, "s-bo"], [null, null]],
    ["threads-bo", [null, "threads-bo"], [null, "threads-bo"]],
    ["bo", ["Bo", "bo"], [null, null]],
    ["THE Élan", ["the Élan", null], [null, null]],
    ["bo the élan", ["Bo the Élan", null], ["Bo the Élan", null]],
    ["bo@peer", [null, "bo@peer"], [null, null]],
    [
      "Threads-Bo@peer.example",
      [null, "threads-bo@peer.example"],
      [null, "threads-bo@peer.example"],
    ],
    ["threads-bo@a.example", [null, null], [null, null]],
    ["@peer", [null, "@peer"], [null, null]],
    ["@peer.example", [null, "@peer.example"], [null, "@peer.example"]],
    ["peer.example", [null, null], [null, null]],
  ];
  const shownName = "Bo the Élan";
  for (const [creator, matches, exactMatches] of cases) {
    for (const [isCreatorExact, expected] of [
      [false, matches],
      [true, exactMatches],
    ] as const) {
      const match = postList.creatorMatch(
        { creator, isCreatorExact },
        shownName,
        bo
      );
      assert.deepEqual(
        [
          match.shownName &&
            shownName.slice(match.shownName.start, match.shownName.end),
          match.userRef &&
            `${bo.name}@${bo.host}`.slice(
              match.userRef.start,
              match.userRef.end
            ),
        ],
        expected,
        `${creator}, exact: ${isCreatorExact}`
      );
    }
  }
});
