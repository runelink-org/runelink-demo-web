import type { DmChannel } from "@runelink/sdk";
import { DmActionsMenu } from "@/components/dms/DmActionsMenu";
import { dmChannelIcon } from "@/components/dms/dm-channel-icon";
import { SidebarRow } from "@/components/sidebar/SidebarRow";
import { getAppRoutePath } from "@/lib/app-route";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type DmListItemProps = {
  dmChannel: DmChannel;
  name: string;
  isSelected: boolean;
  onSelect: (dmChannel: DmChannel) => void;
};

export function DmListItem({
  dmChannel,
  name,
  isSelected,
  onSelect,
}: DmListItemProps) {
  const contextMenu = useContextActionsMenu();
  return (
    <SidebarRow
      menuTarget={contextMenu}
      icon={dmChannelIcon(dmChannel)}
      label={name}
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
