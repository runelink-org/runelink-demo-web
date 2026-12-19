import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type { ServerThread, ServerThreadRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { useEffect, useEffectEvent, useRef } from "react";
import { toast } from "sonner";
import { runPromise } from "@/lib/runtime";
import { threadsAtom } from "@/lib/thread-state";
import { fetchThread } from "@/lib/threads-store";
import { toastFailure } from "@/lib/toast-failure";

/**
 * The thread a route opens, fetched if it isn't loaded, such as an archived
 * one. `onMissing` leaves one that is removed while open, as when it or its
 * channel is deleted, or that isn't found.
 */
export function useOpenThread(
  threadRef: ServerThreadRef | null,
  isConnected: boolean,
  onMissing: () => void
): ServerThread | undefined {
  const thread = useAtomValue(threadsAtom, (state) =>
    threadRef === null ? undefined : state.threadByKey[resourceKey(threadRef)]
  );
  const host = threadRef?.host ?? null;
  const threadId = threadRef?.id ?? null;
  const isLoaded = thread !== undefined;
  // The thread that was loaded, so its removal leaves it without a fetch
  const loadedKeyRef = useRef<string | null>(null);
  const leave = useEffectEvent(onMissing);
  useEffect(() => {
    if (host === null || threadId === null) return undefined;
    const key = resourceKey({ host, id: threadId });
    if (isLoaded) {
      loadedKeyRef.current = key;
      return undefined;
    }
    if (loadedKeyRef.current === key) {
      loadedKeyRef.current = null;
      leave();
      return undefined;
    }
    if (!isConnected) return undefined;
    let isCancelled = false;
    void runPromise(
      fetchThread({ host, id: threadId }).pipe(
        Effect.catchTags({
          RunelinkNotFoundError: () =>
            Effect.sync(() => {
              if (isCancelled) return;
              toast("Thread not found");
              leave();
            }),
        }),
        // Such as on an unreachable host, which reconnecting tries again
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!isCancelled) toastFailure("Couldn't open the thread", error);
          })
        )
      )
    );
    return () => {
      isCancelled = true;
    };
  }, [host, threadId, isLoaded, isConnected]);
  return thread;
}
