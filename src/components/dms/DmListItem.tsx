import type { DmChannel, UserRef } from "@runelink/sdk";
import { DmActionsMenu } from "@/components/dms/DmActionsMenu";
import { DmAvatar } from "@/components/dms/DmAvatar";
import { useDmMembers } from "@/components/dms/use-dm-members";
import { SidebarRow } from "@/components/sidebar/SidebarRow";
import { sidebarRowCutoutClassName } from "@/components/sidebar/sidebar-row-cutout";
import { getAppRoutePath } from "@/lib/app-route";
import { dmChannelName } from "@/lib/dm-display";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type DmListItemProps = {
  dmChannel: DmChannel;
  account: UserRef | null;
  isSelected: boolean;
  onSelect: (dmChannel: DmChannel) => void;
};

export function DmListItem({
  dmChannel,
  account,
  isSelected,
  onSelect,
}: DmListItemProps) {
  const contextMenu = useContextActionsMenu();
  // Only groups list their members, since a one-to-one DM channel names its
  // users
  const { members } = useDmMembers(
    dmChannel.kind === "group" ? dmChannel : null
  );
  return (
    <SidebarRow
      menuTarget={contextMenu}
      avatar={
        <DmAvatar
          dmChannel={dmChannel}
          cutoutClassName={sidebarRowCutoutClassName(isSelected)}
        />
      }
      label={dmChannelName(dmChannel, account, members)}
      subtitle={
        dmChannel.kind === "group" && members.length > 0
          ? `${members.length} ${members.length === 1 ? "Member" : "Members"}`
          : undefined
      }
      isSelected={isSelected}
      href={getAppRoutePath({ screen: "dm", dmChannelRef: dmChannel })}
      onNavigate={() => {
        onSelect(dmChannel);
      }}
      menu={
        <DmActionsMenu
          contextMenu={contextMenu}
          dmChannel={dmChannel}
          className="absolute top-1/2 right-2 -translate-y-1/2"
        />
      }
    />
  );
}
