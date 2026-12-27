import { resourceKey, serverRefOf } from "@runelink/sdk";
import { InlineMessageEditor } from "./InlineMessageEditor";
import { cn } from "@/lib/utils";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { formatMessagePreview } from "@/lib/message-preview";
import type {
  ActiveMessage,
  DmChannel,
  MessageId,
  UserRef,
} from "@runelink/sdk";
import { MessageActionsMenu } from "./MessageActionsMenu";
import { MessageAttachments } from "./MessageAttachments";
import { MessageText } from "./MessageText";
import { DmMemberActionsMenu } from "@/components/dms/DmMemberList";
import { ServerMemberActionsMenu } from "@/components/members/ServerMemberList";
import { useAtomValue } from "@effect/atom-react";
import { membershipsAtom } from "@/lib/memberships-store";
import { sameUserRef } from "@/lib/account-storage";
import {
  conversationRoute,
  conversationTextChannelRef,
} from "@/lib/conversation";
import type { Conversation } from "@/lib/conversation";
import { getAppRoutePath } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import { ThreadStarterCard } from "@/components/threads/ThreadStarterCard";
import { useUserName } from "@/lib/use-user-name";
import { useStartedThread } from "@/lib/use-started-thread";
import { dmChannelsAtom } from "@/lib/dm-channels-store";
import { hasSeveralAdmins } from "@/lib/dm-display";
import { DeletedUserAvatar } from "@/components/members/UserAvatar";
import { initials } from "@/components/members/member-display";
import type { ParentServerChannel } from "@/lib/runelink-store-utils";
import { Ellipsis } from "lucide-react";
import { memo } from "react";
import type { MouseEvent } from "react";

type MessageListItemProps = {
  conversation: Conversation;
  message: ActiveMessage;
  isCompact: boolean;
  leadingMessageOffset: boolean;
  compactTimestamp: string;
  fullTimestamp: string;
  // Null if it was never edited
  editedTimestamp: string | null;
  canDeleteMessage: boolean;
  canModerateMembers: boolean;
  // Where it is being edited, if it is
  editedIn: "row" | "composer" | null;
  // Not until the message has loaded
  onEdit?: (message: ActiveMessage) => void;
  onCancelEdit: () => void;
  onReply?: (message: ActiveMessage) => void;
  onJumpToMessage: (id: MessageId) => void;
  onDeleteMessage: (message: ActiveMessage) => void;
  // Starts writing a thread's first message, in channels
  onStartThread: (message: ActiveMessage) => void;
  onOpenRoute: (route: AppRoute) => void;
};

type AuthorActionsMenuProps = {
  contextMenu: ReturnType<typeof useContextActionsMenu>;
  author: UserRef;
  canModerateMembers: boolean;
};

function ServerAuthorActionsMenu({
  channel,
  author,
  ...props
}: AuthorActionsMenuProps & { channel: ParentServerChannel }) {
  const serverRef = serverRefOf(channel);
  const role = useAtomValue(
    membershipsAtom,
    (state) =>
      state.membersByServerKey[resourceKey(serverRef)]?.find((member) =>
        sameUserRef(member.user, author)
      )?.role
  );
  return (
    <ServerMemberActionsMenu
      {...props}
      contextOnly
      serverRef={serverRef}
      userRef={author}
      role={role}
    />
  );
}

function DmAuthorActionsMenu({
  dmChannel,
  author,
  ...props
}: AuthorActionsMenuProps & { dmChannel: DmChannel }) {
  const members = useAtomValue(
    dmChannelsAtom,
    (state) => state.membersByDmChannelKey[resourceKey(dmChannel)]
  );
  return (
    <DmMemberActionsMenu
      {...props}
      contextOnly
      dmChannel={dmChannel}
      userRef={author}
      role={members?.find((member) => sameUserRef(member.user, author))?.role}
      canStepDown={members !== undefined && hasSeveralAdmins(members)}
    />
  );
}

// Each looks up the author's role in the store of its conversation's members
function AuthorActionsMenu({
  conversation,
  ...props
}: AuthorActionsMenuProps & { conversation: Conversation }) {
  return conversation.kind === "dm" ? (
    <DmAuthorActionsMenu {...props} dmChannel={conversation.dmChannel} />
  ) : (
    <ServerAuthorActionsMenu {...props} channel={conversation.channel} />
  );
}

function EditedMarker({
  className,
  timestamp,
}: {
  className?: string;
  timestamp: string;
}) {
  return (
    <span
      className={cn("text-xs text-muted-foreground", className)}
      title={`Edited ${timestamp}`}
    >
      (edited)
    </span>
  );
}

// Memoized, so a page of messages landing renders only its own rows
export const MessageListItem = memo(MessageListItemContent);

function MessageListItemContent({
  conversation,
  message,
  isCompact,
  leadingMessageOffset,
  compactTimestamp,
  fullTimestamp,
  editedTimestamp,
  canDeleteMessage,
  canModerateMembers,
  editedIn,
  onEdit,
  onCancelEdit,
  onReply,
  onJumpToMessage,
  onDeleteMessage,
  onStartThread,
  onOpenRoute,
}: MessageListItemProps) {
  const channel = conversation.kind === "channel" ? conversation.channel : null;
  const started = useStartedThread(channel, message);
  const isPostStarter =
    conversation.kind === "thread" &&
    conversation.thread.starter_message_id === message.id;
  const contextMenu = useContextActionsMenu();
  const authorContextMenu = useContextActionsMenu();
  const isEditedInRow = editedIn === "row";
  const isEditedShownInline =
    editedTimestamp !== null && message.attachments.length === 0;
  const isOneLine =
    !message.body.includes("\n") && message.attachments.length === 0;
  // The original of a reply as it is now, unless the host sent none
  const replyPreview = message.reply_preview;
  const authorName = useUserName(message.author);
  const replyAuthorName = useUserName(replyPreview?.author ?? null);
  const replyTo =
    message.reply_to != null && message.reply_to !== ""
      ? message.reply_to
      : null;

  function openAuthorMenu(event: MouseEvent<HTMLButtonElement>) {
    if (!message.author) return;
    event.stopPropagation();
    authorContextMenu.openMenuAbove(event.currentTarget);
  }

  const authorAvatar = message.author ? (
    <button
      type="button"
      {...authorContextMenu.targetProps}
      onClick={openAuthorMenu}
      aria-label={`Open ${authorName} menu`}
      aria-haspopup="menu"
      aria-expanded={authorContextMenu.menuProps.open}
      className="pointer-events-auto flex size-10 shrink-0 cursor-pointer select-none items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {initials(authorName)}
    </button>
  ) : (
    <DeletedUserAvatar className="size-10" iconClassName="size-5" />
  );

  return (
    <div key={message.id} className={leadingMessageOffset ? "mt-3" : ""}>
      <article
        id={`message-${message.id}`}
        data-message-id={message.id}
        tabIndex={-1}
        {...(isEditedInRow ? {} : contextMenu.targetProps)}
        className={cn(
          "group relative rounded-2xl border border-transparent px-3 py-1.5 pr-9 transition-colors hover:bg-muted",
          isEditedInRow && "bg-muted pr-3",
          editedIn === "composer" && "bg-primary/14 hover:bg-primary/14"
        )}
      >
        {replyTo === null ? null : (
          <div className="relative mb-1 flex h-5 min-w-0 items-center gap-2 pl-[52px] text-xs text-muted-foreground">
            <span
              aria-hidden="true"
              className="absolute bottom-0 left-5 top-2 w-6 rounded-tl-lg border-l-2 border-t-2 border-muted-foreground/35"
            />
            {replyPreview?.deleted_at === null ? (
              <button
                type="button"
                className="flex min-w-0 items-center gap-2 text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  onJumpToMessage(replyTo);
                }}
                aria-label={`Jump to message from ${replyAuthorName}`}
              >
                {replyPreview.author ? (
                  <>
                    <span
                      className="flex size-4 shrink-0 select-none items-center justify-center rounded-full bg-primary/10 text-[8px] font-semibold text-primary"
                      aria-hidden="true"
                    >
                      {initials(replyAuthorName)}
                    </span>
                    <span className="max-w-48 shrink-0 truncate font-medium">
                      {replyAuthorName}
                    </span>
                  </>
                ) : (
                  <>
                    <DeletedUserAvatar
                      className="size-4 border"
                      iconClassName="size-2.5"
                    />
                    <span className="shrink-0 font-medium italic">
                      {replyAuthorName}
                    </span>
                  </>
                )}
                <span className="truncate">
                  {formatMessagePreview(replyPreview.body)}
                </span>
              </button>
            ) : (
              <span className="truncate italic">
                {replyPreview ? (
                  "Original message was deleted"
                ) : (
                  // Such as from a host that sends no previews
                  <button
                    type="button"
                    className="italic hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={() => {
                      onJumpToMessage(replyTo);
                    }}
                  >
                    Original message
                  </button>
                )}
              </span>
            )}
          </div>
        )}
        {isEditedInRow ? null : (
          <div
            className={`absolute right-1 z-10 flex w-8 justify-end ${
              isCompact && isOneLine
                ? "inset-y-0 items-center"
                : "top-1.5 h-8 items-start"
            }`}
          >
            <button
              type="button"
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground/55 opacity-0 transition group-hover:opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              aria-label="Open message menu"
              {...contextMenu.buttonProps}
            >
              <Ellipsis className="size-4" />
            </button>
          </div>
        )}
        {/* What is beside the text is out of flow and ignores the mouse, so
            dragging a selection there selects up to the line next to it */}
        <div className="relative">
          {isCompact ? (
            <div className="pointer-events-none absolute inset-y-0 left-0 flex w-10 items-center justify-end whitespace-nowrap text-[10px] text-muted-foreground/90 opacity-0 transition group-hover:opacity-100">
              <span className="pointer-events-auto cursor-text select-text">
                {compactTimestamp}
              </span>
            </div>
          ) : null}
          {isCompact ? null : (
            <div className="pointer-events-none absolute inset-y-0 left-0 flex flex-col">
              {authorAvatar}
              {started ? (
                // Down to the middle of the card of the thread it started,
                // which has one line without a title
                <span
                  aria-hidden="true"
                  className={cn(
                    "relative flex-1",
                    started.thread?.title === null ? "mb-[17px]" : "mb-[27px]"
                  )}
                >
                  <span className="absolute top-1 bottom-0 left-5 w-8 rounded-bl-lg border-b-2 border-l-2 border-muted-foreground/35" />
                </span>
              ) : null}
            </div>
          )}
          <div className="pl-[52px]">
            {isCompact ? null : (
              <div className="flex items-center gap-x-2">
                {message.author ? (
                  <button
                    type="button"
                    {...authorContextMenu.targetProps}
                    onClick={openAuthorMenu}
                    aria-haspopup="menu"
                    aria-expanded={authorContextMenu.menuProps.open}
                    className="min-w-0 cursor-pointer truncate font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {authorName}
                  </button>
                ) : (
                  <span className="font-medium italic text-muted-foreground">
                    {authorName}
                  </span>
                )}
                <span className="shrink-0 cursor-text select-text text-[11px] text-muted-foreground">
                  {fullTimestamp}
                </span>
              </div>
            )}
            {isEditedInRow ? (
              <InlineMessageEditor
                host={message.host}
                channelKey={resourceKey(
                  conversationTextChannelRef(conversation)
                )}
                onDelete={onDeleteMessage}
                onCancel={onCancelEdit}
              />
            ) : null}
            {isEditedInRow ||
            (message.body === "" && !isEditedShownInline) ? null : (
              <div
                className={`whitespace-pre-wrap break-words text-sm leading-6 text-foreground/90 ${
                  isCompact ? "" : "mt-1"
                }`}
              >
                <MessageText body={message.body} />
                {isEditedShownInline ? (
                  <EditedMarker
                    className={message.body === "" ? undefined : "ml-2"}
                    timestamp={editedTimestamp}
                  />
                ) : null}
              </div>
            )}
            {isEditedInRow || message.attachments.length === 0 ? null : (
              <>
                <MessageAttachments
                  host={message.host}
                  attachments={message.attachments}
                />
                {editedTimestamp === null ? null : (
                  <EditedMarker
                    className="mt-1 block w-fit"
                    timestamp={editedTimestamp}
                  />
                )}
              </>
            )}
            {channel ? (
              <ThreadStarterCard
                channel={channel}
                message={message}
                onOpenRoute={onOpenRoute}
              />
            ) : null}
          </div>
        </div>
      </article>
      {/* Mounted once opened, since a page of rows mounting menus is slow */}
      {contextMenu.hasOpenedMenu ? (
        <MessageActionsMenu
          contextMenu={contextMenu}
          linkPath={getAppRoutePath(
            conversationRoute(conversation),
            // A post's starter isn't in its thread to link to, so the post is
            isPostStarter ? undefined : message.id
          )}
          message={message}
          canDeleteMessage={canDeleteMessage}
          onDeleteMessage={onDeleteMessage}
          onReply={onReply}
          onEdit={onEdit}
          // A message starts one thread, or opens the one it started
          onStartThread={channel && !started ? onStartThread : undefined}
          onOpenThread={
            started
              ? () => {
                  onOpenRoute(started.route);
                }
              : undefined
          }
        />
      ) : null}
      {!isCompact && authorContextMenu.hasOpenedMenu && message.author ? (
        <AuthorActionsMenu
          conversation={conversation}
          contextMenu={authorContextMenu}
          author={message.author}
          canModerateMembers={canModerateMembers}
        />
      ) : null}
    </div>
  );
}
