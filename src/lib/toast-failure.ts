import * as Effect from "effect/Effect";
import { toast } from "sonner";
import { reportRunelinkFailure } from "@/lib/runelink-debug";
import { requestFailureMessage } from "@/lib/request-failure";
import type { RequestEffect, RequestFailure } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";

// Shows why a user action failed in a toast, and returns the reason for an
// inline error. The reason may be given where the context explains the error
// better. The error itself, with the host's message, goes to the console.
export function toastFailure(
  title: string,
  error: RequestFailure,
  reason = requestFailureMessage(error)
): string {
  reportRunelinkFailure("warn", title, error);
  toast.error(title, { description: reason });
  return reason;
}

/** Runs a user action, showing why it failed in a toast. */
export function runOrToast(
  title: string,
  effect: RequestEffect<unknown>
): void {
  void runPromise(
    effect.pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          toastFailure(title, error);
        })
      )
    )
  );
}

// Shows why an action on several threads failed for some of them, by the
// first failure, and returns the reason, or null if none failed. The noun is
// what the threads are called where they're shown.
export function toastThreadFailures(
  verb: string,
  noun: string,
  failures: readonly RequestFailure[],
  total: number
): string | null {
  const [first] = failures;
  if (first === undefined) return null;
  const title =
    failures.length === total
      ? `Couldn't ${verb} ${total === 1 ? `the ${noun}` : `${noun}s`}`
      : `Couldn't ${verb} ${failures.length} of ${total} ${noun}s`;
  return toastFailure(title, first);
}
