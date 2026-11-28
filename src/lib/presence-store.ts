import type {
  ChosenPresenceStatus,
  PresenceStatus,
  UserPresenceStatus,
  UserRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { sameUserRef } from "@/lib/account-storage";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import { omitRecordKey } from "@/lib/record";
import { request } from "@/lib/runelink-session";
import { bindStoreToSocket, userRefKey } from "@/lib/runelink-store-utils";

/** What the app shows for a user, including the connected account's own
 * chosen status. */
export type DisplayedPresenceStatus = PresenceStatus | ChosenPresenceStatus;

type PresenceState = {
  // Users missing here are offline.
  statusByUserRefKey: Partial<Record<string, PresenceStatus>>;
  // The connected account's status, once its host sends it
  chosenStatus: ChosenPresenceStatus | null;
};

const initialState: PresenceState = {
  statusByUserRefKey: {},
  chosenStatus: null,
};

export const presenceAtom = stateAtom(initialState);

export function applyPresenceStatus({
  user_ref,
  status,
}: UserPresenceStatus): void {
  const key = userRefKey(user_ref);
  // Statuses often arrive again through each server's host.
  const known = getState(presenceAtom).statusByUserRefKey[key] ?? "offline";
  if (known === status) return;
  setState(presenceAtom, (state) => ({
    statusByUserRefKey:
      status === "offline"
        ? omitRecordKey(state.statusByUserRefKey, key)
        : { ...state.statusByUserRefKey, [key]: status },
  }));
}

export function applyChosenPresenceStatus(status: ChosenPresenceStatus): void {
  setState(presenceAtom, { chosenStatus: status });
}

/** What to show for a user: the connected account sees its chosen status. */
export function selectPresenceStatus(
  state: PresenceState,
  userRef: UserRef,
  connectedAccount: UserRef | null
): DisplayedPresenceStatus {
  if (sameUserRef(connectedAccount, userRef)) {
    return state.chosenStatus ?? "offline";
  }
  return state.statusByUserRefKey[userRefKey(userRef)] ?? "offline";
}

// Not applied optimistically: the host sends the new status to each of the
// account's connections, including this one, in the order they were chosen.
export const updateChosenPresenceStatus = Effect.fn(
  "Presence.updateChosenPresenceStatus"
)(function* (status: ChosenPresenceStatus) {
  yield* request({ type: "presence_status_update", data: { status } });
});

function reset(): void {
  setState(presenceAtom, initialState);
}

// Statuses belong to the socket rather than the account.
bindStoreToSocket(reset);
