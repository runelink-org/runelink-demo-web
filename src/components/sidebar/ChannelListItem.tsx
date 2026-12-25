import type { ServerChannel } from "@runelink/sdk";
import { FileText, Hash, MessagesSquare } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ChannelActionsMenu } from "@/components/sidebar/ChannelActionsMenu";
import { SidebarRow } from "@/components/sidebar/SidebarRow";
import { getAppRoutePath } from "@/lib/app-route";
import { serverRefOf, textChannelRefOf } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import type {
  DocumentServerChannel,
  ParentServerChannel,
} from "@/lib/runelink-store-utils";
import { isParentChannel } from "@/lib/runelink-store-utils";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import {
  readPositionsAtom,
  selectForumUnreadCount,
  selectUnreadCount,
} from "@/lib/read-positions-store";
import { useMessagePrefetch } from "@/lib/use-message-prefetch";

type ChannelListItemProps = {
  channel: ParentServerChannel | DocumentServerChannel;
  isSelected: boolean;
  indentPx: number;
  canDeleteChannel: boolean;
  onSelect: (channel: ServerChannel) => void;
  onDeleteChannel: (channel: ServerChannel) => void;
  onEditChannel: (channel: ServerChannel) => void;
};

export function ChannelListItem(props: ChannelListItemProps) {
  const { channel } = props;
  return isParentChannel(channel) ? (
    <MessageChannelRow {...props} channel={channel} />
  ) : (
    <ChannelRow {...props} icon={FileText} unreadCount={0} />
  );
}

function MessageChannelRow({
  channel,
  ...props
}: ChannelListItemProps & { channel: ParentServerChannel }) {
  const prefetchProps = useMessagePrefetch(channel);
  // A forum's unread count includes its posts', which aren't listed here
  const unreadCount = useAtomValue(readPositionsAtom, (state) =>
    channel.kind === "forum"
      ? selectForumUnreadCount(state, channel)
      : selectUnreadCount(state, textChannelRefOf(channel))
  );
  return (
    <ChannelRow
      {...props}
      channel={channel}
      icon={channel.kind === "forum" ? MessagesSquare : Hash}
      unreadCount={unreadCount}
      readsWhenSelected={channel.kind === "text"}
      // Forums open on their posts, not their messages
      {...(channel.kind === "text" ? prefetchProps : {})}
    />
  );
}

function ChannelRow({
  channel,
  canDeleteChannel,
  onSelect,
  onDeleteChannel,
  onEditChannel,
  ...rowProps
}: ChannelListItemProps & {
  icon: LucideIcon;
  unreadCount: number;
  readsWhenSelected?: boolean;
} & Partial<ReturnType<typeof useMessagePrefetch>>) {
  // Cancel the long press as soon as the tree starts a drag at 5px.
  const contextMenu = useContextActionsMenu(5);
  return (
    <SidebarRow
      {...rowProps}
      menuTarget={contextMenu}
      label={channel.title}
      href={getAppRoutePath({
        screen: "channel",
        serverRef: serverRefOf(channel),
        channelId: channel.id,
      })}
      onNavigate={() => {
        onSelect(channel);
      }}
      menu={
        <ChannelActionsMenu
          contextMenu={contextMenu}
          channel={channel}
          canDeleteChannel={canDeleteChannel}
          className="absolute top-1/2 right-2 -translate-y-1/2"
          onDeleteChannel={onDeleteChannel}
          onEditChannel={onEditChannel}
        />
      }
    />
  );
}
