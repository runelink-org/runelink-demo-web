import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type {
  ResourceKey,
  ServerThread,
  ServerThreadId,
  ServerThreadRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useEffectEvent, useMemo, useRef } from "react";
import { toast } from "sonner";
import { getState } from "@/lib/atom-registry";
import type { RequestFailure } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { threadsAtom } from "@/lib/thread-state";
import { checkMissingThreads, fetchThread, isPost } from "@/lib/threads-store";
import { toastFailure } from "@/lib/toast-failure";

function withoutActivity(thread: ServerThread | undefined) {
  return thread && { ...thread, message_count: 0, latest_message: null };
}

// Keeps its value while only the thread's activity changes
function openThreadAtom(key: ResourceKey<ServerThreadId> | null) {
  return threadsAtom.pipe(
    Atom.map(({ threadByKey }) =>
      key === null ? undefined : threadByKey[key]
    ),
    Atom.withEquality<ServerThread | undefined>((a, b) =>
      Equal.equals(withoutActivity(a), withoutActivity(b))
    )
  );
}

/**
 * The thread a route opens, fetched if it isn't loaded, such as an archived
 * one. `onMissing` leaves one that is removed while open, as when it or its
 * channel is deleted, or that isn't found. `noun` names it where it doesn't
 * open. Its message count and latest message can be old, so that new messages
 * don't render the whole app.
 */
export function useOpenThread(
  threadRef: ServerThreadRef | null,
  isConnected: boolean,
  noun: "thread" | "post",
  onMissing: () => void
): ServerThread | undefined {
  const threadKey = threadRef === null ? null : resourceKey(threadRef);
  const thread = useAtomValue(
    useMemo(() => openThreadAtom(threadKey), [threadKey])
  );
  const host = threadRef?.host ?? null;
  const threadId = threadRef?.id ?? null;
  const isLoaded = thread !== undefined;
  // The thread that was loaded, so its removal leaves it without a fetch
  const loadedKeyRef = useRef<string | null>(null);
  const leave = useEffectEvent(onMissing);
  const showNotFound = useEffectEvent(() => {
    toast(noun === "post" ? "Post not found" : "Thread not found");
  });
  const showFailure = useEffectEvent((error: RequestFailure) => {
    toastFailure(`Couldn't open the ${noun}`, error);
  });
  useEffect(() => {
    if (host === null || threadId === null) {
      loadedKeyRef.current = null;
      return undefined;
    }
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
              showNotFound();
              leave();
            }),
        }),
        // Such as on an unreachable host, which reconnecting tries again
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!isCancelled) showFailure(error);
          })
        )
      )
    );
    return () => {
      isCancelled = true;
    };
  }, [host, threadId, isLoaded, isConnected]);
  // A post is fetched again on reconnecting, for changes missed meanwhile,
  // as the server's threads loaded then leave out posts. One deleted meanwhile
  // is removed, which leaves it.
  const wasConnectedRef = useRef(isConnected);
  useEffect(() => {
    const isReconnected = isConnected && !wasConnectedRef.current;
    wasConnectedRef.current = isConnected;
    if (!isReconnected || host === null || threadId === null) return;
    const loaded =
      getState(threadsAtom).threadByKey[resourceKey({ host, id: threadId })];
    if (loaded !== undefined && isPost(loaded)) {
      void runPromise(checkMissingThreads([loaded]));
    }
  }, [host, threadId, isConnected]);
  return thread;
}
