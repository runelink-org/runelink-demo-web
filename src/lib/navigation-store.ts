import { resourceKey } from "@runelink/sdk";
import type {
  DmChannelRef,
  ResourceKey,
  ServerChannelId,
  ServerId,
  ServerRef,
} from "@runelink/sdk";
import { appAtomRegistry, stateAtom } from "@/lib/atom-registry";
import {
  bindStoreToActiveAccount,
  sameResource,
} from "@/lib/runelink-store-utils";

type NavigationState = {
  selectedServerRef: ServerRef | null;
  // Channel IDs are on their server's host
  selectedChannelIdByServerKey: Record<
    ResourceKey<ServerId>,
    ServerChannelId | null
  >;
  // The DM to reopen when the DMs are selected again
  selectedDmChannelRef: DmChannelRef | null;
};

const initialState: NavigationState = {
  selectedServerRef: null,
  selectedChannelIdByServerKey: {},
  selectedDmChannelRef: null,
};

export const navigationAtom = stateAtom(initialState);

export function selectServer(serverRef: ServerRef | null): void {
  appAtomRegistry.update(navigationAtom, (state) =>
    sameResource(state.selectedServerRef, serverRef)
      ? state
      : { ...state, selectedServerRef: serverRef }
  );
}

export function selectChannel(
  serverRef: ServerRef,
  channelId: ServerChannelId | null
): void {
  appAtomRegistry.update(navigationAtom, (state) => {
    const serverKey = resourceKey(serverRef);
    const currentChannelId =
      state.selectedChannelIdByServerKey[serverKey] ?? null;
    if (
      sameResource(state.selectedServerRef, serverRef) &&
      currentChannelId === channelId
    ) {
      return state;
    }

    return {
      ...state,
      selectedServerRef: serverRef,
      selectedChannelIdByServerKey: {
        ...state.selectedChannelIdByServerKey,
        [serverKey]: channelId,
      },
    };
  });
}

export function selectDmChannel(dmChannelRef: DmChannelRef | null): void {
  appAtomRegistry.update(navigationAtom, (state) =>
    sameResource(state.selectedDmChannelRef, dmChannelRef)
      ? state
      : { ...state, selectedDmChannelRef: dmChannelRef }
  );
}

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(navigationAtom, initialState);
});
