import type { ServerChannel } from "@runelink/sdk";
import { Hash } from "lucide-react";
import { ChannelActionsMenu } from "@/components/sidebar/ChannelActionsMenu";
import { SidebarRow } from "@/components/sidebar/SidebarRow";
import { getAppRoutePath } from "@/lib/app-route";
import { serverRefOf, textChannelRefOf } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import type { TextServerChannel } from "@/lib/runelink-store-utils";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import {
  readPositionsAtom,
  selectUnreadCount,
} from "@/lib/read-positions-store";
import { useMessagePrefetch } from "@/lib/use-message-prefetch";

type ChannelListItemProps = {
  channel: TextServerChannel;
  isSelected: boolean;
  indentPx: number;
  canDeleteChannel: boolean;
  onSelect: (channel: ServerChannel) => void;
  onDeleteChannel: (channel: ServerChannel) => void;
  onEditChannel: (channel: ServerChannel) => void;
};

export function ChannelListItem({
  channel,
  isSelected,
  indentPx,
  canDeleteChannel,
  onSelect,
  onDeleteChannel,
  onEditChannel,
}: ChannelListItemProps) {
  // Cancel the long press as soon as the tree starts a drag at 5px.
  const contextMenu = useContextActionsMenu(5);
  const prefetchProps = useMessagePrefetch(channel);
  const unreadCount = useAtomValue(readPositionsAtom, (state) =>
    selectUnreadCount(state, textChannelRefOf(channel))
  );
  return (
    <SidebarRow
      menuTarget={contextMenu}
      icon={Hash}
      label={channel.title}
      isSelected={isSelected}
      indentPx={indentPx}
      unreadCount={unreadCount}
      href={getAppRoutePath({
        screen: "channel",
        serverRef: serverRefOf(channel),
        channelId: channel.id,
      })}
      onNavigate={() => {
        onSelect(channel);
      }}
      {...prefetchProps}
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
