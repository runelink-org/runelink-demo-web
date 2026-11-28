import { TYPING_HEARTBEAT_INTERVAL_MS, resourceKey } from "@runelink/sdk";
import type { TextChannelRef } from "@runelink/sdk";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import { sameUserRef } from "@/lib/account-storage";
import { appAtomRegistry, getState } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { presenceAtom } from "@/lib/presence-store";
import { reportRunelinkFailure } from "@/lib/runelink-debug";
import { connectionAtom } from "@/lib/runelink-session";
import { runFork } from "@/lib/runtime";
import {
  accountTypingAtom,
  forgetEndedTyping,
  selectTypingChannelRefs,
  sendTypingChannels,
} from "@/lib/typing-store";

// The channels last sent on this socket. A new socket starts with none.
let sentKey = "";
let endTimer: ReturnType<typeof setTimeout> | undefined;
let stop: (() => void) | undefined;

// Whether the socket is authenticated as the active account. Requests check
// the active account again as they start, which `runFork` does at once.
function isAuthenticated(): boolean {
  const { status, connectedAccount } = getState(connectionAtom);
  return (
    status === "connected" &&
    connectedAccount !== null &&
    sameUserRef(connectedAccount, authAtom.pipe(getState, getActiveAccount))
  );
}

/** The channels to send: none while invisible, or before the chosen status
 * is known. */
function channelsToSend(): TextChannelRef[] {
  const { chosenStatus } = getState(presenceAtom);
  if (chosenStatus === null || chosenStatus === "invisible") return [];
  return accountTypingAtom.pipe(getState, selectTypingChannelRefs);
}

// The same for the same channels in any order
function keyOf(textChannelRefs: readonly TextChannelRef[]): string {
  return Arr.sort(textChannelRefs.map(resourceKey), Order.String).join(" ");
}

function send(textChannelRefs: TextChannelRef[]): void {
  sentKey = keyOf(textChannelRefs);
  // A lost update is corrected by the next change or heartbeat, or the
  // host's timeout.
  runFork(
    sendTypingChannels(textChannelRefs).pipe(
      Effect.catchTags({
        // The socket changed, which sends the channels again, or its host
        // doesn't support typing.
        NotConnectedError: () => Effect.void,
        SessionChangedError: () => Effect.void,
        RunelinkConnectionError: () => Effect.void,
        RunelinkDisconnectedError: () => Effect.void,
        RunelinkUnsupportedCapabilityError: () => Effect.void,
      }),
      Effect.catch((error) =>
        Effect.sync(() => {
          reportRunelinkFailure("warn", "Sending typing failed", error);
        })
      )
    )
  );
}

// Sends the channels as soon as they change, without moving the heartbeat.
function sendIfChanged(): void {
  if (!isAuthenticated()) {
    sentKey = "";
    return;
  }
  const textChannelRefs = channelsToSend();
  if (keyOf(textChannelRefs) !== sentKey) send(textChannelRefs);
}

function scheduleEnd(): void {
  // Forgetting ended typing schedules again first, which this replaces.
  const next = forgetEndedTyping();
  clearTimeout(endTimer);
  if (next !== null) {
    endTimer = setTimeout(scheduleEnd, next - Date.now());
  }
}

/** Sends the channels the account is typing in whenever they change, and
 * every heartbeat while there are any. */
export function startTypingSender(): void {
  if (stop) return;
  const unsubscribes = [
    appAtomRegistry.subscribe(accountTypingAtom, () => {
      scheduleEnd();
      sendIfChanged();
    }),
    appAtomRegistry.subscribe(presenceAtom, sendIfChanged),
    appAtomRegistry.subscribe(connectionAtom, sendIfChanged),
  ];
  const heartbeat = setInterval(() => {
    if (!isAuthenticated()) return;
    const textChannelRefs = channelsToSend();
    if (textChannelRefs.length > 0) send(textChannelRefs);
  }, TYPING_HEARTBEAT_INTERVAL_MS);
  // Including after a hot reload
  scheduleEnd();
  sendIfChanged();
  stop = () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    clearInterval(heartbeat);
    clearTimeout(endTimer);
    stop = undefined;
  };
}

import.meta.hot?.dispose(() => stop?.());
