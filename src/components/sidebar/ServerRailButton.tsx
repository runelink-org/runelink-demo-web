import type { Server, ServerChannelKind } from "@runelink/sdk";
import { NavigationLink } from "@/components/NavigationLink";
import { getServerMonogram } from "@/components/sidebar/server-display";
import { ServerActionsMenu } from "@/components/sidebar/ServerActionsMenu";
import { useRailTooltip } from "@/components/sidebar/use-rail-tooltip";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { cn } from "@/lib/utils";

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
  const contextMenu = useContextActionsMenu();
  const railTooltip = useRailTooltip<HTMLAnchorElement>(
    server.title,
    contextMenu.menuProps.open
  );

  return (
    <>
      <NavigationLink
        {...contextMenu.targetProps}
        {...railTooltip.targetProps}
        ref={railTooltip.ref}
        href={href}
        className={cn(
          "group relative flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl border text-sm font-semibold",
          isSelected
            ? "border-primary/30 bg-primary text-primary-foreground"
            : "border-sidebar-border bg-sidebar-accent text-sidebar-foreground hover:border-sidebar-foreground/35 hover:bg-sidebar-accent/80"
        )}
        onNavigate={onSelect}
        aria-current={isSelected ? "location" : undefined}
        aria-label={server.title}
      >
        <span
          className="pointer-events-none absolute -left-2 top-1/2 h-6 w-1 -translate-y-1/2 rounded-full bg-primary opacity-0 transition-[height,opacity] group-hover:opacity-60 data-[selected=true]:h-8 data-[selected=true]:opacity-100"
          data-selected={isSelected}
        />
        <span
          className={cn(
            "pointer-events-none select-none",
            isSelected ? "text-primary-foreground" : "text-sidebar-foreground"
          )}
        >
          {getServerMonogram(server.title)}
        </span>
      </NavigationLink>

      <ServerActionsMenu
        contextOnly
        contextMenu={contextMenu}
        server={server}
        onOpenServerSettings={onOpenServerSettings}
        canCreateChannels={canCreateChannels}
        onCreateChannel={onCreateChannel}
        onLeaveServer={onLeaveServer}
      />

      {railTooltip.tooltip}
    </>
  );
}
