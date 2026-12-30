import type { Server, ServerChannelKind } from "@runelink/sdk";
import { Cog, Ellipsis, FolderPlus, Hash, LogOut, Pencil } from "lucide-react";
import { CopyOtherSubmenu } from "@/components/CopyOtherSubmenu";
import { IdIcon } from "@/components/icons/IdIcon";
import { getAppRoutePath, inviteLink } from "@/lib/app-route";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { copyToClipboard } from "@/lib/clipboard";
import { formatServerCliPath } from "@/lib/cli-path";
import { useProfileActions } from "@/lib/profile-actions-context";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type ServerActionsMenuProps = {
  contextMenu?: ReturnType<typeof useContextActionsMenu>;
  server: Server;
  contextOnly?: boolean;
  onOpenServerSettings: (server: Server) => void;
  canCreateChannels: boolean;
  onCreateChannel: (server: Server, kind: ServerChannelKind) => void;
  onLeaveServer: (server: Server) => void;
};

export function ServerActionsMenu({
  contextMenu,
  server,
  contextOnly = false,
  onOpenServerSettings,
  canCreateChannels,
  onCreateChannel,
  onLeaveServer,
}: ServerActionsMenuProps) {
  const { editServerProfile } = useProfileActions();
  return (
    <DropdownMenu {...contextMenu?.menuProps}>
      {contextOnly ? null : (
        <DropdownMenuTrigger
          {...contextMenu?.targetProps}
          render={
            <button
              type="button"
              className="flex size-8 cursor-pointer items-center justify-center rounded-xl text-sidebar-foreground/55 transition hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              aria-label="Open server menu"
            />
          }
        >
          <Ellipsis className="size-4" />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        anchor={contextMenu?.anchor}
        align={contextMenu?.anchor ? "start" : "end"}
        side="bottom"
        sideOffset={contextMenu?.anchor ? 0 : 8}
        className="w-72"
        // Focusing the server could scroll the list during the drag
        finalFocus={() => !contextMenu?.wasClosedByDrag()}
      >
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            onOpenServerSettings(server);
          }}
        >
          <Cog className="size-4" />
          <span className="font-medium">Server Settings</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            editServerProfile(server);
          }}
        >
          <Pencil className="size-4" />
          <span className="font-medium">Edit Server Profile</span>
        </DropdownMenuItem>
        {canCreateChannels ? (
          <>
            <DropdownMenuItem
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={() => {
                onCreateChannel(server, "text");
              }}
            >
              <Hash className="size-4" />
              <span className="font-medium">Create Channel</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={() => {
                onCreateChannel(server, "category");
              }}
            >
              <FolderPlus className="size-4" />
              <span className="font-medium">Create Category</span>
            </DropdownMenuItem>
          </>
        ) : null}
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            void copyToClipboard(server.id, `Copied server ID: ${server.id}`);
          }}
        >
          <IdIcon className="size-4" />
          <span className="font-medium">Copy Server ID</span>
        </DropdownMenuItem>
        <CopyOtherSubmenu
          options={[
            ...(server.visibility === "public"
              ? [
                  {
                    label: "Invite Link",
                    value: inviteLink(server),
                    successLabel: "Copied invite link.",
                  },
                ]
              : []),
            {
              label: "Server Link",
              value: new URL(
                getAppRoutePath({ screen: "server", serverRef: server }),
                window.location.origin
              ).href,
              successLabel: "Copied server link.",
            },
            {
              label: "Path for CLI",
              value: formatServerCliPath(server),
              successLabel: "Copied CLI path.",
            },
          ]}
        />
        <DropdownMenuItem
          variant="destructive"
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            onLeaveServer(server);
          }}
        >
          <LogOut className="size-4" />
          <span className="font-medium">Leave Server</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
