import { serverRefOf, textChannelRefOf, threadTitle } from "@runelink/sdk";
import type {
  DmChannel,
  ServerThread,
  TextChannelRef,
  UserRef,
} from "@runelink/sdk";
import type { ConversationRoute } from "@/lib/app-route";
import type {
  ParentServerChannel,
  TextServerChannel,
} from "@/lib/runelink-store-utils";

/**
 * What the messages pane shows: a server text channel, a thread beneath one
 * or a forum, or a DM channel.
 */
export type Conversation =
  | { kind: "channel"; channel: TextServerChannel }
  | { kind: "thread"; thread: ServerThread; channel: ParentServerChannel }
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
  switch (conversation.kind) {
    case "channel": {
      return textChannelRefOf(conversation.channel);
    }
    case "thread": {
      return textChannelRefOf(conversation.thread);
    }
    case "dm": {
      return textChannelRefOf(conversation.dmChannel);
    }
  }
}

export function conversationRoute(
  conversation: Conversation
): ConversationRoute {
  switch (conversation.kind) {
    case "channel": {
      return {
        screen: "channel",
        serverRef: serverRefOf(conversation.channel),
        channelId: conversation.channel.id,
      };
    }
    case "thread": {
      return threadRoute(conversation.thread);
    }
    case "dm": {
      return { screen: "dm", dmChannelRef: conversation.dmChannel };
    }
  }
}

export function threadRoute(
  thread: ServerThread
): Extract<ConversationRoute, { screen: "thread" }> {
  return {
    screen: "thread",
    serverRef: serverRefOf(thread),
    channelId: thread.parent_channel_id,
    threadId: thread.id,
  };
}

/** The conversation's name as its header shows it. */
export function conversationTitle(conversation: Conversation): string {
  switch (conversation.kind) {
    case "channel": {
      return `#${conversation.channel.title}`;
    }
    case "thread": {
      return threadTitle(conversation.thread);
    }
    case "dm": {
      return conversation.name;
    }
  }
}

/**
 * The input's placeholder, which names an untitled thread generically since
 * its title is the starter message's first line.
 */
export function composerPlaceholder(conversation: Conversation): string {
  if (conversation.kind === "thread" && conversation.thread.title == null) {
    return "Message thread";
  }
  return `Message ${conversationTitle(conversation)}`;
}
