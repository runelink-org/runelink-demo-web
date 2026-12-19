import { useAtomValue } from "@effect/atom-react";
import { textChannelRefOf, threadTitle } from "@runelink/sdk";
import type { ServerThread } from "@runelink/sdk";
import {
  Archive,
  ArchiveRestore,
  LogIn,
  LogOut,
  Settings,
  Trash2,
} from "lucide-react";
import { useRef } from "react";
import { CopyOtherSubmenu } from "@/components/CopyOtherSubmenu";
import { IdIcon } from "@/components/icons/IdIcon";
import { SidebarActionsMenu } from "@/components/sidebar/SidebarActionsMenu";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { getAppRoutePath } from "@/lib/app-route";
import { copyToClipboard } from "@/lib/clipboard";
import { formatThreadCliPath } from "@/lib/cli-path";
import { threadRoute } from "@/lib/conversation";
import { hasReadPosition, readPositionsAtom } from "@/lib/read-positions-store";
import { joinThread, leaveThread, updateThread } from "@/lib/threads-store";
import { runOrToast } from "@/lib/toast-failure";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type ThreadActionsMenuProps = {
  contextMenu?: ReturnType<typeof useContextActionsMenu>;
  thread: ServerThread;
  // Whether the user started it or can edit its parent channel
  canManage: boolean;
  onOpenSettings: (thread: ServerThread) => void;
  // Passed where the user can delete it
  onDelete?: (thread: ServerThread) => void;
  className?: string;
  forceVisible?: boolean;
};

function threadCopyOptions(thread: ServerThread) {
  return [
    {
      label: "Thread Link",
      value: new URL(
        getAppRoutePath(threadRoute(thread)),
        window.location.origin
      ).href,
      successLabel: "Copied thread link.",
    },
    {
      label: "Raw Text Channel ID",
      value: thread.text_channel_id,
      successLabel: `Copied raw text channel ID: ${thread.text_channel_id}`,
    },
    {
      label: "Path for CLI",
      value: formatThreadCliPath(thread),
      successLabel: "Copied CLI path.",
    },
  ];
}

export function ThreadActionsMenu({
  contextMenu,
  thread,
  canManage,
  onOpenSettings,
  onDelete,
  className,
  forceVisible = false,
}: ThreadActionsMenuProps) {
  const settingsOnCloseRef = useRef(false);
  const isJoined = useAtomValue(readPositionsAtom, (state) =>
    hasReadPosition(state, textChannelRefOf(thread))
  );
  const isArchived = thread.archived_at !== null;
  return (
    <SidebarActionsMenu
      contextMenu={contextMenu}
      label={threadTitle(thread)}
      className={className}
      contentClassName="w-64"
      forceVisible={forceVisible}
      finalFocus={() => {
        if (!settingsOnCloseRef.current) return true;
        settingsOnCloseRef.current = false;
        onOpenSettings(thread);
        return false;
      }}
    >
      {canManage ? (
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            settingsOnCloseRef.current = true;
          }}
        >
          <Settings className="size-4" />
          <span className="font-medium">Thread Settings</span>
        </DropdownMenuItem>
      ) : null}
      {canManage ? (
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            runOrToast(
              isArchived
                ? "Couldn't reopen the thread"
                : "Couldn't archive the thread",
              updateThread(thread, { archived: !isArchived })
            );
          }}
        >
          {isArchived ? (
            <ArchiveRestore className="size-4" />
          ) : (
            <Archive className="size-4" />
          )}
          <span className="font-medium">
            {isArchived ? "Reopen Thread" : "Archive Thread"}
          </span>
        </DropdownMenuItem>
      ) : null}
      {isJoined ? (
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            runOrToast("Couldn't leave the thread", leaveThread(thread));
          }}
        >
          <LogOut className="size-4" />
          <span className="font-medium">Leave Thread</span>
        </DropdownMenuItem>
      ) : (
        // Threads without messages can't be joined yet
        thread.latest_message !== null && (
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              runOrToast("Couldn't join the thread", joinThread(thread));
            }}
          >
            <LogIn className="size-4" />
            <span className="font-medium">Join Thread</span>
          </DropdownMenuItem>
        )
      )}
      <DropdownMenuItem
        className="cursor-pointer gap-3 rounded-xl px-3 py-2"
        onClick={() => {
          void copyToClipboard(thread.id, `Copied thread ID: ${thread.id}`);
        }}
      >
        <IdIcon className="size-4" />
        <span className="font-medium">Copy Thread ID</span>
      </DropdownMenuItem>
      <CopyOtherSubmenu options={threadCopyOptions(thread)} />
      {onDelete ? (
        <DropdownMenuItem
          variant="destructive"
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            onDelete(thread);
          }}
        >
          <Trash2 className="size-4" />
          <span className="font-medium">Delete Thread</span>
        </DropdownMenuItem>
      ) : null}
    </SidebarActionsMenu>
  );
}
