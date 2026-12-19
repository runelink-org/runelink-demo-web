import { useAtomValue } from "@effect/atom-react";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import type { ActiveMessage } from "@runelink/sdk";
import { useRef } from "react";
import { Copy, MessagesSquare, Pencil, Reply, Trash2 } from "lucide-react";
import { CopyOtherSubmenu } from "@/components/CopyOtherSubmenu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { copyToClipboard } from "@/lib/clipboard";
import { formatMessageCliPath } from "@/lib/cli-path";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { getAppRoutePath } from "@/lib/app-route";
import type { ConversationRoute } from "@/lib/app-route";

type MessageActionsMenuProps = {
  contextMenu: ReturnType<typeof useContextActionsMenu>;
  conversationRoute: ConversationRoute;
  message: ActiveMessage;
  canDeleteMessage: boolean;
  // Not where nothing can be sent, as in an archived thread
  onReply?: (message: ActiveMessage) => void;
  onEdit: (message: ActiveMessage) => void;
  onDeleteMessage: (message: ActiveMessage) => void;
  // In channels, a message starts a thread or opens the one it started
  onStartThread?: (message: ActiveMessage) => void;
  onOpenThread?: () => void;
};

export function MessageActionsMenu({
  contextMenu: { menuProps, anchor },
  conversationRoute,
  message,
  canDeleteMessage,
  onReply,
  onEdit,
  onDeleteMessage,
  onStartThread,
  onOpenThread,
}: MessageActionsMenuProps) {
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const canEdit =
    message.author !== null &&
    message.author.name === activeAccount?.name &&
    message.author.host === activeAccount?.host;
  const actionOnCloseRef = useRef<
    "reply" | "edit" | "delete" | "thread" | null
  >(null);

  return (
    <DropdownMenu {...menuProps}>
      <DropdownMenuContent
        anchor={anchor}
        align={anchor?.align ?? "start"}
        side="bottom"
        sideOffset={anchor?.align === undefined ? 0 : 8}
        className="w-52"
        aria-label="Message actions"
        finalFocus={() => {
          const action = actionOnCloseRef.current;
          actionOnCloseRef.current = null;
          if (action === "edit") {
            onEdit(message);
          } else if (action === "reply") {
            onReply?.(message);
          } else if (action === "thread") {
            onStartThread?.(message);
          } else if (action === "delete") onDeleteMessage(message);
          return action === null;
        }}
      >
        {canEdit ? (
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              actionOnCloseRef.current = "edit";
            }}
          >
            <Pencil className="size-4" />
            <span className="font-medium">Edit Message</span>
          </DropdownMenuItem>
        ) : null}
        {onReply ? (
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              actionOnCloseRef.current = "reply";
            }}
          >
            <Reply className="size-4" />
            <span className="font-medium">Reply</span>
          </DropdownMenuItem>
        ) : null}
        {onOpenThread ? (
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={onOpenThread}
          >
            <MessagesSquare className="size-4" />
            <span className="font-medium">Open Thread</span>
          </DropdownMenuItem>
        ) : null}
        {onStartThread ? (
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              actionOnCloseRef.current = "thread";
            }}
          >
            <MessagesSquare className="size-4" />
            <span className="font-medium">Create Thread</span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            void copyToClipboard(message.body, "Copied message text.");
          }}
        >
          <Copy className="size-4" />
          <span className="font-medium">Copy Text</span>
        </DropdownMenuItem>
        <CopyOtherSubmenu
          options={[
            {
              label: "Message Link",
              value: new URL(
                getAppRoutePath(conversationRoute, message.id),
                window.location.origin
              ).href,
              successLabel: "Copied message link.",
            },
            {
              label: "Message ID",
              value: message.id,
              successLabel: `Copied message ID: ${message.id}`,
            },
            {
              label: "Path for CLI",
              value: formatMessageCliPath(message),
              successLabel: "Copied CLI path.",
            },
          ]}
        />
        {canDeleteMessage ? (
          <DropdownMenuItem
            variant="destructive"
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              actionOnCloseRef.current = "delete";
            }}
          >
            <Trash2 className="size-4" />
            <span className="font-medium">Delete Message</span>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
