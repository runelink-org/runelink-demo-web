import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { toast } from "sonner";

class ClipboardWriteError extends Schema.TaggedError<ClipboardWriteError>()(
  "ClipboardWriteError",
  {}
) {}

const copy = Effect.fn("Clipboard.copy")(function* (
  value: string,
  successLabel: string | null,
  failureLabel: string
) {
  if (typeof navigator === "undefined" || navigator.clipboard === undefined) {
    toast.error("Clipboard is not available.");
    return false;
  }

  return yield* Effect.tryPromise({
    try: () => navigator.clipboard.writeText(value),
    catch: () => new ClipboardWriteError(),
  }).pipe(
    Effect.match({
      onSuccess: () => {
        if (successLabel !== null) toast.success(successLabel);
        return true;
      },
      onFailure: () => {
        toast.error(failureLabel);
        return false;
      },
    })
  );
});

/** Copies text, and returns whether it did. Failing always shows a toast. */
export function copyToClipboard(
  value: string,
  successLabel: string | null,
  failureLabel = "Failed to copy."
): Promise<boolean> {
  return Effect.runPromise(copy(value, successLabel, failureLabel));
}
