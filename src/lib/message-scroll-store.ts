import type {
  MessageId,
  MessagePosition,
  ResourceKey,
  TextChannelId,
} from "@runelink/sdk";
import { appAtomRegistry, stateAtom } from "@/lib/atom-registry";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

// Where a reader was in a text channel: a message in view and how far its top
// was below the top of the view, "start" at the top of a post, or null at the
// newest message. A message keeps its place as messages load or unload around
// it, unlike a scroll offset. Until a channel opens at its first unread
// message, which may have to load, it's the read position before that message.
export type MessageScrollPosition =
  | { messageId: MessageId; offset: number }
  | { after: MessagePosition | null }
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
