import { useAtomValue } from "@effect/atom-react";
import type { Host, ServerRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { useEffect } from "react";
import { callsAtom, loadCalls } from "@/lib/calls-store";
import { connectionAtom } from "@/lib/runelink-session";
import { sameResource } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";

/**
 * Loads the calls in the account's servers, by host: once for each socket, for
 * servers joined since, and when updates of a host may have been missed.
 */
export function useLoadCalls(
  memberships: readonly { readonly server: ServerRef }[] | undefined
): void {
  const isConnected = useAtomValue(
    connectionAtom,
    (state) => state.status === "connected"
  );
  const requested = useAtomValue(
    callsAtom,
    (state) => state.requestedServerRefs
  );
  useEffect(() => {
    if (!isConnected) return;
    const missingByHost = new Map<Host, ServerRef[]>();
    for (const { server } of memberships ?? []) {
      if (requested.some((serverRef) => sameResource(serverRef, server))) {
        continue;
      }
      missingByHost.set(server.host, [
        ...(missingByHost.get(server.host) ?? []),
        server,
      ]);
    }
    for (const [host, serverRefs] of missingByHost) {
      // The home host says when a host that can't be reached is back
      void runPromise(
        loadCalls(host, serverRefs).pipe(
          Effect.ignore({ log: "Debug", message: "Failed to load calls" })
        )
      );
    }
  }, [isConnected, memberships, requested]);
}
