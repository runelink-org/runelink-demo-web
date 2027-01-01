import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type { ActiveMessage } from "@runelink/sdk";
import { useRef, useState } from "react";
import {
  Copy,
  MessageSquareText,
  Pencil,
  Reply,
  Smile,
  Trash2,
} from "lucide-react";
import { ReactionsDialog } from "./ReactionUsers";
import { CopyOtherSubmenu } from "@/components/CopyOtherSubmenu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { copyToClipboard } from "@/lib/clipboard";
import { formatMessageCliPath } from "@/lib/cli-path";
import { reactionsAtom, setReaction } from "@/lib/reactions-store";
import { runOrToast } from "@/lib/toast-failure";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";

const QUICK_EMOJI = ["👍", "❤️", "😂", "🎉", "😮", "😢"];

type MessageActionsMenuProps = {
  contextMenu: ReturnType<typeof useContextActionsMenu>;
  linkPath: string;
  message: ActiveMessage;
  canDeleteMessage: boolean;
  // Not where nothing can be sent
  onReply?: (message: ActiveMessage) => void;
  onEdit?: (message: ActiveMessage) => void;
  onDeleteMessage: (message: ActiveMessage) => void;
  // In channels, a message starts a thread or opens the one it started
  onStartThread?: (message: ActiveMessage) => void;
  onOpenThread?: () => void;
};

export function MessageActionsMenu({
  contextMenu: { menuProps, anchor },
  linkPath,
  message,
  canDeleteMessage,
  onReply,
  onEdit,
  onDeleteMessage,
  onStartThread,
  onOpenThread,
}: MessageActionsMenuProps) {
  const actionOnCloseRef = useRef<
    "reply" | "edit" | "delete" | "thread" | "reactions" | null
  >(null);
  const key = resourceKey(message);
  const hasReactions = useAtomValue(
    reactionsAtom,
    (state) => (state[key]?.counts.length ?? 0) > 0
  );
  const [isShowingReactions, setIsShowingReactions] = useState(false);

  return (
    <>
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
              onEdit?.(message);
            } else if (action === "reply") {
              onReply?.(message);
            } else if (action === "thread") {
              onStartThread?.(message);
            } else if (action === "reactions") {
              setIsShowingReactions(true);
            } else if (action === "delete") onDeleteMessage(message);
            return action === null;
          }}
        >
          <DropdownMenuGroup
            aria-label="React"
            className="flex justify-between pb-1"
          >
            {QUICK_EMOJI.map((emoji) => (
              <DropdownMenuItem
                key={emoji}
                className="size-8 cursor-pointer justify-center rounded-xl p-0 text-lg"
                aria-label={`React with ${emoji}`}
                onClick={() => {
                  runOrToast(
                    "Couldn't add reaction",
                    setReaction(message, emoji, true)
                  );
                }}
              >
                {emoji}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          {onEdit ? (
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
              <MessageSquareText className="size-4" />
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
              <MessageSquareText className="size-4" />
              <span className="font-medium">Create Thread</span>
            </DropdownMenuItem>
          ) : null}
          {hasReactions ? (
            <DropdownMenuItem
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={() => {
                actionOnCloseRef.current = "reactions";
              }}
            >
              <Smile className="size-4" />
              <span className="font-medium">View Reactions</span>
            </DropdownMenuItem>
          ) : null}
          {message.body === "" ? null : (
            <DropdownMenuItem
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={() => {
                void copyToClipboard(message.body, "Copied message text.");
              }}
            >
              <Copy className="size-4" />
              <span className="font-medium">Copy Text</span>
            </DropdownMenuItem>
          )}
          <CopyOtherSubmenu
            options={[
              {
                label: "Message Link",
                value: new URL(linkPath, window.location.origin).href,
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
      <ReactionsDialog
        messageRef={message}
        open={isShowingReactions}
        onOpenChange={setIsShowingReactions}
      />
    </>
  );
}
