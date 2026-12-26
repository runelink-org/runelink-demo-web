import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";

const MAX_FETCHES = 3;

/**
 * Fetches and applies a list. Hosts send updates before they reply, so the
 * reply may predate a change the client has already applied: while
 * `generation` changes during a fetch, the list is fetched again, up to three
 * times, and the last reply is then applied anyway, with `isCurrent` false if
 * it changed during that fetch too. A list that
 * `isDiscarded`, such as one of another account, is neither fetched again nor
 * applied.
 *
 * @returns the list applied, or none if it was discarded.
 */
export function fetchUntilCurrent<A, E, R>(
  generation: () => unknown,
  isDiscarded: () => boolean,
  fetch: Effect.Effect<A, E, R>,
  apply: (result: A, isCurrent: boolean) => void,
  fetches = MAX_FETCHES
): Effect.Effect<Option.Option<A>, E, R> {
  return Effect.suspend(() => {
    const before = generation();
    return Effect.flatMap(fetch, (result) => {
      if (isDiscarded()) return Effect.succeedNone;
      const isCurrent = generation() === before;
      if (!isCurrent && fetches > 1) {
        return fetchUntilCurrent(
          generation,
          isDiscarded,
          fetch,
          apply,
          fetches - 1
        );
      }
      apply(result, isCurrent);
      return Effect.succeedSome(result);
    });
  });
}
