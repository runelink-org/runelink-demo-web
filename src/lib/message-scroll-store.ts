import type {
  MessageId,
  MessagePosition,
  ResourceKey,
  TextChannelId,
} from "@runelink/sdk";
import { appAtomRegistry, stateAtom } from "@/lib/atom-registry";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

// Where a reader was in a text channel
export type MessageScrollPosition =
  // A message in view and how far its top was below the top of the view. It
  // keeps its place as messages load or unload around it, unlike a scroll
  // offset.
  | { messageId: MessageId; offset: number }
  // At the first message after a read position, until it loads
  | { after: MessagePosition | null }
  // At the top of a post
  | "start"
  // At the newest message
  | null;

// Scroll positions by text channel key
export const messageScrollAtom = stateAtom<
  Record<ResourceKey<TextChannelId>, MessageScrollPosition>
>({});

export function setScrollPosition(
  channelKey: ResourceKey<TextChannelId>,
  position: MessageScrollPosition
): void {
  appAtomRegistry.update(messageScrollAtom, (positionByChannelKey) =>
    positionByChannelKey[channelKey] === position
      ? positionByChannelKey
      : { ...positionByChannelKey, [channelKey]: position }
  );
}

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(messageScrollAtom, {});
});
