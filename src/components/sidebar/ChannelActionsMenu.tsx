import { useRef } from "react";
import type { ServerChannel, ServerChannelKind } from "@runelink/sdk";
import { Copy, FolderPlus, Hash, Settings, Trash2 } from "lucide-react";
import { IdIcon } from "@/components/icons/IdIcon";
import { CopyOtherSubmenu } from "@/components/CopyOtherSubmenu";
import type { CopyOption } from "@/components/CopyOtherSubmenu";
import { SidebarActionsMenu } from "@/components/sidebar/SidebarActionsMenu";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { copyToClipboard } from "@/lib/clipboard";
import { getAppRoutePath } from "@/lib/app-route";
import { serverRefOf, textChannelRefOf } from "@runelink/sdk";
import { formatChannelCliPath, formatTextChannelCliPath } from "@/lib/cli-path";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type ChannelActionsMenuProps = {
  contextMenu?: ReturnType<typeof useContextActionsMenu>;
  channel: ServerChannel;
  canDeleteChannel: boolean;
  onDeleteChannel: (channel: ServerChannel) => void;
  onEditChannel: (channel: ServerChannel) => void;
  // Passed for categories when the user can create channels
  onCreateChild?: (kind: ServerChannelKind) => void;
  // Passed for a document where its text is loaded
  documentText?: string;
  className?: string;
  forceVisible?: boolean;
};

function getCopyOptions(channel: ServerChannel): CopyOption[] {
  const path = formatChannelCliPath(channel);
  const link = {
    label: "Channel Link",
    value: new URL(
      getAppRoutePath({
        screen: "channel",
        serverRef: serverRefOf(channel),
        channelId: channel.id,
      }),
      window.location.origin
    ).href,
    successLabel: "Copied channel link.",
  };
  const cliPath = {
    label: "Path for CLI",
    value: path,
    successLabel: "Copied CLI path.",
  };
  switch (channel.kind) {
    case "text":
    case "forum": {
      return [
        link,
        {
          label: "Raw Text Channel ID",
          value: channel.text_channel_id,
          successLabel: `Copied raw text channel ID: ${channel.text_channel_id}`,
        },
        {
          label: "Path for CLI (Server Channel)",
          value: path,
          successLabel: "Copied CLI path (server channel).",
        },
        {
          label: "Path for CLI (Text Channel)",
          value: formatTextChannelCliPath(textChannelRefOf(channel)),
          successLabel: "Copied CLI path (text channel).",
        },
      ];
    }
    case "category": {
      return [cliPath];
    }
    case "document":
    case "voice": {
      return [link, cliPath];
    }
  }
}

export function ChannelActionsMenu({
  contextMenu,
  channel,
  canDeleteChannel,
  onDeleteChannel,
  onEditChannel,
  onCreateChild,
  documentText = "",
  className,
  forceVisible = false,
}: ChannelActionsMenuProps) {
  const editOnCloseRef = useRef(false);
  const isCategory = channel.kind === "category";
  const idLabel = isCategory ? "category ID" : "channel ID";
  return (
    <SidebarActionsMenu
      contextMenu={contextMenu}
      label={channel.title}
      className={className}
      contentClassName="w-64"
      forceVisible={forceVisible}
      finalFocus={() => {
        // Focusing its button could scroll the list during the drag
        if (contextMenu?.wasClosedByDrag()) return false;
        if (!editOnCloseRef.current) return true;
        editOnCloseRef.current = false;
        onEditChannel(channel);
        return false;
      }}
    >
      {onCreateChild ? (
        <>
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              onCreateChild("text");
            }}
          >
            <Hash className="size-4" />
            <span className="font-medium">Create Channel</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              onCreateChild("category");
            }}
          >
            <FolderPlus className="size-4" />
            <span className="font-medium">Create Category</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <DropdownMenuItem
        className="cursor-pointer gap-3 rounded-xl px-3 py-2"
        onClick={() => {
          editOnCloseRef.current = true;
        }}
      >
        <Settings className="size-4" />
        <span className="font-medium">
          {isCategory ? "Category" : "Channel"} Settings
        </span>
      </DropdownMenuItem>
      {documentText === "" ? null : (
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            void copyToClipboard(documentText, "Copied document text.");
          }}
        >
          <Copy className="size-4" />
          <span className="font-medium">Copy Text</span>
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        className="cursor-pointer gap-3 rounded-xl px-3 py-2"
        onClick={() => {
          void copyToClipboard(channel.id, `Copied ${idLabel}: ${channel.id}`);
        }}
      >
        <IdIcon className="size-4" />
        <span className="font-medium">
          Copy {isCategory ? "Category" : "Channel"} ID
        </span>
      </DropdownMenuItem>
      <CopyOtherSubmenu options={getCopyOptions(channel)} />
      {canDeleteChannel ? (
        <DropdownMenuItem
          variant="destructive"
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            onDeleteChannel(channel);
          }}
        >
          <Trash2 className="size-4" />
          <span className="font-medium">
            {isCategory ? "Delete Category" : "Delete Channel"}
          </span>
        </DropdownMenuItem>
      ) : null}
    </SidebarActionsMenu>
  );
}
