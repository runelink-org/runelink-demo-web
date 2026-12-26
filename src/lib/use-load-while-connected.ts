import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { useEffect, useEffectEvent, useState } from "react";
import { requestFailureMessage } from "@/lib/request-failure";
import { connectionAtom } from "@/lib/runelink-session";
import type { RequestEffect } from "@/lib/runelink-session";
import { runFork } from "@/lib/runtime";

/**
 * Loads something as it is shown, and again after each reconnect or change of
 * its version. Returns why it last failed.
 */
export function useLoadWhileConnected(
  load: () => RequestEffect<void>,
  version?: string | number
): string | null {
  const [error, setError] = useState<string | null>(null);
  const isConnected = useAtomValue(
    connectionAtom,
    (state) => state.status === "connected"
  );
  const start = useEffectEvent(load);
  useEffect(() => {
    if (!isConnected) return undefined;
    const fiber = runFork(
      start().pipe(
        Effect.match({
          onSuccess: () => {
            setError(null);
          },
          onFailure: (failure) => {
            setError(requestFailureMessage(failure));
          },
        })
      )
    );
    return () => {
      fiber.interruptUnsafe();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Load again when the version changes.
  }, [isConnected, version]);
  return error;
}
