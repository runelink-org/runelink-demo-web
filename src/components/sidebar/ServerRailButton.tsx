import { resourceKey } from "@runelink/sdk";
import type { Server, ServerChannelKind } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { RailLink } from "@/components/sidebar/RailLink";
import { getServerMonogram } from "@/components/sidebar/server-display";
import { ServerActionsMenu } from "@/components/sidebar/ServerActionsMenu";
import { unreadServerKeysAtom } from "@/lib/unread-servers";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type ServerRailButtonProps = {
  isSelected: boolean;
  server: Server;
  href: string;
  onSelect: () => void;
  onOpenServerSettings: (server: Server) => void;
  canCreateChannels: boolean;
  onCreateChannel: (server: Server, kind: ServerChannelKind) => void;
  onLeaveServer: (server: Server) => void;
};

export function ServerRailButton({
  isSelected,
  server,
  href,
  onSelect,
  onOpenServerSettings,
  canCreateChannels,
  onCreateChannel,
  onLeaveServer,
}: ServerRailButtonProps) {
  const contextMenu = useContextActionsMenu({ isDraggable: true });
  const isUnread = useAtomValue(unreadServerKeysAtom, (keys) =>
    keys.has(resourceKey(server))
  );

  return (
    <>
      <div {...contextMenu.targetProps}>
        <RailLink
          label={server.title}
          href={href}
          isSelected={isSelected}
          isUnread={isUnread}
          onSelect={onSelect}
          isTooltipSuppressed={contextMenu.menuProps.open}
          className="text-sm font-semibold"
        >
          <span className="pointer-events-none select-none">
            {getServerMonogram(server.title)}
          </span>
        </RailLink>
      </div>

      {/* Mounted once opened, since a menu for each server is slow to render */}
      {contextMenu.hasOpenedMenu ? (
        <ServerActionsMenu
          contextOnly
          contextMenu={contextMenu}
          server={server}
          onOpenServerSettings={onOpenServerSettings}
          canCreateChannels={canCreateChannels}
          onCreateChannel={onCreateChannel}
          onLeaveServer={onLeaveServer}
        />
      ) : null}
    </>
  );
}
