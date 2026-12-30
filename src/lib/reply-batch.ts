import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";

const BATCH_MS = 100;

let currentBatch: Latch.Latch | null = null;

/**
 * Waits for the batch of replies in progress to end, so that replies that
 * arrive in a row, such as those for each server, update the app at once. The
 * first starts a batch without waiting for it.
 */
export const awaitReplyBatch: Effect.Effect<void> = Effect.suspend(() => {
  if (currentBatch) return currentBatch.await;
  const batch = Latch.makeUnsafe();
  currentBatch = batch;
  return Effect.sleep(BATCH_MS).pipe(
    Effect.andThen(
      Effect.suspend(() => {
        currentBatch = null;
        return batch.open;
      })
    ),
    Effect.forkDetach({ startImmediately: true }),
    Effect.asVoid
  );
});
