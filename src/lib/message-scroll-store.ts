import type { ResourceKey, TextChannelId } from "@runelink/sdk";
import { appAtomRegistry, stateAtom } from "@/lib/atom-registry";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

// A message in view, by element ID, and its position in the messages
export type ScrollAnchor = { readonly id: string; readonly top: number };

// Where a text channel's messages were scrolled to, with the messages then in
// view, which keep that place if messages load above them meanwhile
export type ScrollPosition = {
  readonly scrollTop: number;
  readonly anchors: readonly ScrollAnchor[];
};

export const messageScrollAtom = stateAtom<
  Record<ResourceKey<TextChannelId>, ScrollPosition>
>({});

export function setScrollPosition(
  channelKey: ResourceKey<TextChannelId>,
  position: ScrollPosition
): void {
  appAtomRegistry.update(messageScrollAtom, (positionByChannelKey) => ({
    ...positionByChannelKey,
    [channelKey]: position,
  }));
}

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(messageScrollAtom, {});
});
