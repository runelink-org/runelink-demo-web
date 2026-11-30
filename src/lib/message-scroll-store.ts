import type { ResourceKey, TextChannelId } from "@runelink/sdk";
import { appAtomRegistry, stateAtom } from "@/lib/atom-registry";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

// Scroll positions by text channel key
export const messageScrollAtom = stateAtom<
  Record<ResourceKey<TextChannelId>, number>
>({});

export function setScrollTop(
  channelKey: ResourceKey<TextChannelId>,
  scrollTop: number
): void {
  appAtomRegistry.update(messageScrollAtom, (scrollTopByChannelKey) => ({
    ...scrollTopByChannelKey,
    [channelKey]: scrollTop,
  }));
}

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(messageScrollAtom, {});
});
