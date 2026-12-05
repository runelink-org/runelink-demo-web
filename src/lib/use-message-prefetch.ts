import type { Host, TextChannelId } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FocusEvent, PointerEvent } from "react";
import { accountStorageKey, sameUserRef } from "@/lib/account-storage";
import { getState } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { fetchLatestMessages, loadOpenedMessages } from "@/lib/messages-store";
import type { RequestFailure, RunelinkSession } from "@/lib/runelink-session";
import { connectionAtom } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";

const PREFETCH_DELAY_MS = 150;

function isConnectedToActiveAccount(): boolean {
  const account = authAtom.pipe(getState, getActiveAccount);
  const connection = getState(connectionAtom);
  return (
    account !== null &&
    connection.status === "connected" &&
    sameUserRef(account, connection.connectedAccount)
  );
}

function runInBackground(
  load: Effect.Effect<void, RequestFailure, RunelinkSession>
): void {
  if (!isConnectedToActiveAccount()) return;
  // Opening the conversation retries a failed background load.
  void runPromise(load.pipe(Effect.ignore));
}

// Loads a sidebar row's latest messages while it is on screen, and what
// opening it loads once it is hovered or focused, so that it opens with
// messages ready.
export function useMessagePrefetch(owner: {
  readonly host: Host;
  readonly text_channel_id: TextChannelId;
}) {
  const { host, text_channel_id: textChannelId } = owner;
  // Changes with the account too, which can change without disconnecting
  const connectedAccountKey = useAtomValue(connectionAtom, (connection) =>
    connection.status === "connected" && connection.connectedAccount !== null
      ? accountStorageKey(connection.connectedAccount)
      : null
  );
  const [isOnScreen, setIsOnScreen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const ref = useCallback((element: HTMLElement | null) => {
    if (!element) return undefined;
    const observer = new IntersectionObserver((entries) => {
      setIsOnScreen(entries.at(-1)?.isIntersecting ?? false);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (connectedAccountKey !== null && isOnScreen) {
      runInBackground(fetchLatestMessages({ host, id: textChannelId }));
    }
  }, [connectedAccountKey, host, isOnScreen, textChannelId]);

  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Cancel a hover's prefetch for the previous channel or account.
  useEffect(() => cancel, [cancel, connectedAccountKey, host, textChannelId]);

  function prefetch() {
    cancel();
    runInBackground(loadOpenedMessages({ host, id: textChannelId }));
  }

  // Props for the row's link
  return {
    ref,
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse") return;
      cancel();
      timer.current = setTimeout(prefetch, PREFETCH_DELAY_MS);
    },
    onPointerLeave: cancel,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(":focus-visible")) prefetch();
    },
    onBlur: cancel,
  };
}
