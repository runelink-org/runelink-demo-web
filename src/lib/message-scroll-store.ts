import type { MessageId, ResourceKey, TextChannelId } from "@runelink/sdk";
import { appAtomRegistry, stateAtom } from "@/lib/atom-registry";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

// Where a reader was in a text channel: a message in view and how far its top,
// or the edge given, was below the top of the view, "start" at the top of a
// post, or null at the newest message. A message keeps its place as messages
// load or unload around it, unlike a scroll offset.
export type MessageScrollPosition =
  | {
      messageId: MessageId;
      offset: number;
      edge?: "bottom";
    }
  | "start"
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
