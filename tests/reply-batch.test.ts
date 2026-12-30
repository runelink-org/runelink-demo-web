import assert from "node:assert/strict";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { awaitReplyBatch } from "../src/lib/reply-batch.ts";

it.effect("replies after the first are applied together", () =>
  Effect.gen(function* () {
    const applied: string[] = [];
    const reply = (name: string) =>
      awaitReplyBatch.pipe(
        Effect.andThen(
          Effect.sync(() => {
            applied.push(name);
          })
        ),
        Effect.forkChild({ startImmediately: true })
      );

    yield* reply("first");
    assert.deepEqual(applied, ["first"]);
    yield* reply("second");
    yield* TestClock.adjust("60 millis");
    yield* reply("third");
    assert.deepEqual(applied, ["first"]);
    yield* TestClock.adjust("40 millis");
    assert.deepEqual(applied, ["first", "second", "third"]);

    // The next one starts a batch of its own
    yield* reply("fourth");
    assert.equal(applied.at(-1), "fourth");
    yield* TestClock.adjust("100 millis");
  })
);
