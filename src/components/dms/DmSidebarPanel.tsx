import { resourceKey } from "@runelink/sdk";
import type {
  DmChannel,
  DmChannelMembership,
  DmChannelRef,
  NewDmChannel,
} from "@runelink/sdk";
import { MessageCircle, Plus } from "lucide-react";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { CreateDmDialog } from "@/components/dms/CreateDmDialog";
import { DmListItem } from "@/components/dms/DmListItem";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  readPositionsAtom,
  sortByLatestMessage,
} from "@/lib/read-positions-store";
import type { RequestEffect } from "@/lib/runelink-session";
import { sameResource } from "@/lib/runelink-store-utils";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type DmSidebarPanelProps = {
  memberships: readonly DmChannelMembership[] | null;
  error: string | null;
  // Passed when loading the DMs failed, rather than connecting
  onRetry?: () => void;
  selectedDmChannelRef: DmChannelRef | null;
  onSelectDm: (dmChannel: DmChannel) => void;
  onOpenDmSettings: (dmChannel: DmChannel) => void;
  onCreateDm: (newDmChannel: NewDmChannel) => RequestEffect<void>;
};

/** The account's DM channels, listed in place of a server's channels. */
export function DmSidebarPanel({
  memberships,
  error,
  onRetry,
  selectedDmChannelRef,
  onSelectDm,
  onOpenDmSettings,
  onCreateDm,
}: DmSidebarPanelProps) {
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const backgroundMenu = useContextActionsMenu();
  const readPositions = useAtomValue(readPositionsAtom);

  function renderList() {
    if (memberships === null) {
      if (error !== null) return null;
      return (
        <div className="rounded-2xl border border-sidebar-border/70 bg-sidebar-accent/70 px-4 py-3 text-sm text-sidebar-foreground/70">
          Loading DMs...
        </div>
      );
    }
    if (memberships.length === 0) {
      return (
        <p className="px-2 text-sm text-sidebar-foreground/70">No DMs yet.</p>
      );
    }
    return (
      <div className="flex flex-col gap-0.5">
        {sortByLatestMessage(memberships, readPositions).map(
          ({ dm_channel: dmChannel }) => (
            <DmListItem
              key={resourceKey(dmChannel)}
              dmChannel={dmChannel}
              isSelected={sameResource(dmChannel, selectedDmChannelRef)}
              onSelect={onSelectDm}
              onOpenSettings={onOpenDmSettings}
            />
          )
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-sidebar-border/80 px-4 py-4">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <h2 className="min-w-0 flex-1 truncate text-lg font-semibold text-sidebar-foreground">
            Direct Messages
          </h2>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 rounded-xl text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                  onClick={() => {
                    setIsCreateOpen(true);
                  }}
                  aria-label="New message"
                />
              }
            >
              <Plus className="size-4" />
            </TooltipTrigger>
            <TooltipContent side="bottom">New message</TooltipContent>
          </Tooltip>
        </div>
      </div>
      <div
        {...backgroundMenu.targetProps}
        className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-9"
        data-sidebar-scroll
      >
        {error === null ? null : (
          <div className="mb-3 flex items-center gap-3 rounded-2xl border border-destructive/15 bg-destructive/5 px-4 py-3 text-sm text-sidebar-foreground/80">
            <p className="min-w-0 flex-1">{error}</p>
            {onRetry ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="shrink-0"
                onClick={onRetry}
              >
                Retry
              </Button>
            ) : null}
          </div>
        )}
        {renderList()}
      </div>
      <DropdownMenu {...backgroundMenu.menuProps}>
        <DropdownMenuContent
          anchor={backgroundMenu.anchor}
          align="start"
          sideOffset={0}
          className="w-64"
        >
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              setIsCreateOpen(true);
            }}
          >
            <MessageCircle className="size-4" />
            <span className="font-medium">Create DM</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isCreateOpen ? (
        <CreateDmDialog
          onClose={() => {
            setIsCreateOpen(false);
          }}
          onCreateDm={onCreateDm}
        />
      ) : null}
    </div>
  );
}
