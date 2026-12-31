import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type { RequestEffect, RequestFailure } from "@/lib/runelink-session";
import { bindStoreToSocket } from "@/lib/runelink-store-utils";

// How long opening something uses what prefetching it loaded
export const RECENT_LOAD_MS = 5000;

const recentLoads = new Map<string, Deferred.Deferred<void, RequestFailure>>();

/**
 * Runs a load, or waits for the same one if it's running or finished in the
 * last few seconds, such as on opening something right after it was prefetched.
 */
export function shareRecentLoad(
  key: string,
  load: RequestEffect<void>
): RequestEffect<void> {
  // Uninterruptible until the load is running, so it is never registered
  // without starting
  return Effect.uninterruptibleMask((restore) =>
    Effect.suspend(() => {
      const recent = recentLoads.get(key);
      if (recent !== undefined) return restore(Deferred.await(recent));
      const done: Deferred.Deferred<void, RequestFailure> =
        Deferred.makeUnsafe();
      recentLoads.set(key, done);
      const forget = Effect.sync(() => {
        if (recentLoads.get(key) === done) recentLoads.delete(key);
      });
      const shared = load.pipe(
        // First, so that callers that saw it fail can load again
        Effect.onError(() => forget),
        Effect.onExit((exit) => Deferred.done(done, exit)),
        Effect.andThen(Effect.sleep(RECENT_LOAD_MS)),
        Effect.andThen(forget)
      );
      // Detached, so a caller that stops waiting does not cancel the load for
      // the others
      return Effect.forkDetach(shared, { startImmediately: true }).pipe(
        Effect.andThen(restore(Deferred.await(done)))
      );
    })
  );
}

/** Has what is under a key load anew, as once it's removed. */
export function forgetRecentLoads(keyPrefix: string): void {
  for (const key of recentLoads.keys()) {
    if (key.startsWith(keyPrefix)) recentLoads.delete(key);
  }
}

// Loads after reconnecting are for what was missed meanwhile
bindStoreToSocket(() => {
  recentLoads.clear();
});
