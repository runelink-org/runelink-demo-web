import { serverRefOf, textChannelRefOf } from "@runelink/sdk";
import type { DmChannel, TextChannelRef, UserRef } from "@runelink/sdk";
import type { ConversationRoute } from "@/lib/app-route";
import type { TextServerChannel } from "@/lib/runelink-store-utils";

/** What the messages pane shows: a server text channel or a DM channel. */
export type Conversation =
  | { kind: "channel"; channel: TextServerChannel }
  | {
      kind: "dm";
      dmChannel: DmChannel;
      // From `dmChannelDisplay`
      name: string;
      avatarUsers: readonly UserRef[];
    };

export function conversationTextChannelRef(
  conversation: Conversation
): TextChannelRef {
  return textChannelRefOf(
    conversation.kind === "channel"
      ? conversation.channel
      : conversation.dmChannel
  );
}

export function conversationRoute(
  conversation: Conversation
): ConversationRoute {
  return conversation.kind === "channel"
    ? {
        screen: "channel",
        serverRef: serverRefOf(conversation.channel),
        channelId: conversation.channel.id,
      }
    : { screen: "dm", dmChannelRef: conversation.dmChannel };
}

/** The conversation's name as its header and input show it. */
export function conversationTitle(conversation: Conversation): string {
  return conversation.kind === "channel"
    ? `#${conversation.channel.title}`
    : conversation.name;
}
