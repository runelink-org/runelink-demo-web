import { textChannelRefOf } from "@runelink/sdk";
import type { DmChannel } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { DmActionsMenu } from "@/components/dms/DmActionsMenu";
import { DmAvatar } from "@/components/dms/DmAvatar";
import { useDmMembers } from "@/components/dms/use-dm-members";
import { SidebarRow } from "@/components/sidebar/SidebarRow";
import { sidebarRowCutoutClassName } from "@/components/sidebar/sidebar-row-cutout";
import { getAppRoutePath } from "@/lib/app-route";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { dmChannelDisplay } from "@/lib/dm-display";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import {
  readPositionsAtom,
  selectUnreadCount,
} from "@/lib/read-positions-store";
import { usersAtom } from "@/lib/users-store";
import { useMessagePrefetch } from "@/lib/channel-prefetch";

type DmListItemProps = {
  dmChannel: DmChannel;
  isSelected: boolean;
  onSelect: (dmChannel: DmChannel) => void;
  onOpenSettings: (dmChannel: DmChannel) => void;
};

export function DmListItem({
  dmChannel,
  isSelected,
  onSelect,
  onOpenSettings,
}: DmListItemProps) {
  const contextMenu = useContextActionsMenu();
  const account = useAtomValue(authAtom, getActiveAccount);
  const { members } = useDmMembers(dmChannel);
  const userByRefKey = useAtomValue(usersAtom, (state) => state.userByRefKey);
  const { name, avatarUsers } = dmChannelDisplay(
    dmChannel,
    account,
    userByRefKey,
    members
  );
  const prefetchProps = useMessagePrefetch(dmChannel);
  const unreadCount = useAtomValue(readPositionsAtom, (state) =>
    selectUnreadCount(state, textChannelRefOf(dmChannel))
  );
  return (
    <SidebarRow
      menuTarget={contextMenu}
      avatar={
        <DmAvatar
          kind={dmChannel.kind}
          users={avatarUsers}
          cutoutClassName={sidebarRowCutoutClassName(isSelected)}
        />
      }
      label={name}
      subtitle={
        dmChannel.kind === "group" && members.length > 0
          ? `${members.length} ${members.length === 1 ? "Member" : "Members"}`
          : undefined
      }
      isSelected={isSelected}
      unreadCount={unreadCount}
      href={getAppRoutePath({ screen: "dm", dmChannelRef: dmChannel })}
      onNavigate={() => {
        onSelect(dmChannel);
      }}
      {...prefetchProps}
      menu={
        <DmActionsMenu
          contextMenu={contextMenu}
          dmChannel={dmChannel}
          name={name}
          onOpenSettings={onOpenSettings}
          className="absolute top-1/2 right-2 -translate-y-1/2"
        />
      }
    />
  );
}
