import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { formatMessagePreview } from "@/lib/message-preview";
import {
  MessageIdSchema,
  resourceKey,
  serverRefOf,
  threadTitle,
} from "@runelink/sdk";
import type {
  ActiveMessage,
  DmChannel,
  Message,
  MessageId,
  NewMessage,
  MessagePosition,
  ResourceKey,
  ServerChannel,
  ServerThread,
  TextChannelId,
  TextChannelRef,
  UserRef,
} from "@runelink/sdk";
import {
  Fragment,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SubmitEvent, KeyboardEvent, ReactNode, RefObject } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ChevronRight,
  Hash,
  LoaderCircle,
  MessageSquareText,
  MessagesSquare,
  PanelRight,
  ServerCrash,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ChannelActionsMenu } from "@/components/sidebar/ChannelActionsMenu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { sameUserRef, tryGetItem, trySetItem } from "@/lib/account-storage";
import { DmActionsMenu } from "@/components/dms/DmActionsMenu";
import { DmAvatar } from "@/components/dms/DmAvatar";
import { DmUserAvatarButton } from "@/components/dms/DmUserAvatarButton";
import { otherDmUserRef } from "@/lib/dm-display";
import {
  composerPlaceholder,
  conversationRoute,
  conversationTextChannelRef,
  conversationTitle,
} from "@/lib/conversation";
import type { Conversation } from "@/lib/conversation";
import { isSubmitKey, useIsTouchInput } from "@/lib/touch-input";
import { hourCycleAtom } from "@/lib/hour-cycle";
import { useAtomValue } from "@effect/atom-react";
import {
  closeMessageEdit,
  EMPTY_COMPOSER,
  getComposer,
  messageComposerAtom,
  nextAttempt,
  updateComposer as updateChannel,
} from "@/lib/message-composer-store";
import type {
  ChannelComposerState,
  ComposerTarget,
} from "@/lib/message-composer-store";
import {
  messageScrollAtom,
  setScrollPosition,
} from "@/lib/message-scroll-store";
import type { MessageScrollPosition } from "@/lib/message-scroll-store";
import { setOpenTextChannel } from "@/lib/message-sound";
import {
  cancelJumpToMessage,
  createMessage,
  deleteMessage,
  fetchNewerMessages,
  fetchOlderMessages,
  jumpToMessage as moveWindowToMessage,
  messagesAtom,
  noteMessagesInView,
} from "@/lib/messages-store";
import type { MessagesInView, MessageWindow } from "@/lib/messages-store";
import { getState } from "@/lib/atom-registry";
import {
  isInsideTarget,
  useContextActionsMenu,
} from "@/lib/use-context-actions-menu";
import { jumpTo, useOpenMessages } from "@/lib/use-open-messages";
import { useAuthorName } from "@/lib/use-user-name";
import { ComposerNotice } from "./messages/ComposerNotice";
import { DeleteMessageDialog } from "./messages/DeleteMessageDialog";
import { MessageComposerForm } from "./messages/MessageComposerForm";
import { MessageListItem } from "./messages/MessageListItem";
import { TypingIndicator } from "./messages/TypingIndicator";
import { noteMessageSent } from "@/lib/typing-store";
import type { RequestEffect } from "@/lib/runelink-session";
import * as Effect from "effect/Effect";
import { reportRunelinkFailure } from "@/lib/runelink-debug";
import { sendWithFiles } from "@/lib/assets-store";
import { attachFiles, attachFilesToEdit, droppedFiles } from "@/lib/file-input";
import { requestFailureMessage } from "@/lib/request-failure";
import { runPromise } from "@/lib/runtime";
import {
  isLaterPosition,
  markRead,
  firstUnreadRequestAtom,
  newMessagesAtom,
  setNewMessages,
  showFirstUnread,
  readPositionsAtom,
} from "@/lib/read-positions-store";
import { DeleteChannelDialog } from "@/components/sidebar/DeleteChannelDialog";
import { HeaderTitleButton } from "@/components/HeaderTitleButton";
import { NavigationLink } from "@/components/NavigationLink";
import { ThreadActionsMenu } from "@/components/threads/ThreadActionsMenu";
import { ThreadStarterCard } from "@/components/threads/ThreadStarterCard";
import { getAppRoutePath, getContentRoute } from "@/lib/app-route";
import { OpenLinkContext } from "@/lib/open-link-context";
import type { AppRoute } from "@/lib/app-route";
import { isThreadOf, threadsAtom, threadsOfChannel } from "@/lib/thread-state";
import { ThreadStarterMessage } from "@/components/threads/ThreadStarterMessage";
import { DeleteThreadsDialog } from "@/components/threads/DeleteThreadsDialog";
import { PostNavigation } from "@/components/forums/PostNavigation";
import { PostStarter } from "@/components/forums/PostStarter";
import { cn } from "@/lib/utils";

type MessagesPaneProps = {
  conversation: Conversation | null;
  targetMessageId: MessageId | null;
  isSidebarLoading: boolean;
  sidebarError: string | null;
  emptyState: { header: string; title: string; description?: string };
  activeAccount: UserRef | null;
  canModerateMessages: boolean;
  canDeleteChannel: boolean;
  // Goes back to the sidebar on narrow layouts
  onDeselectChannel: () => void;
  // Creates a thread from a message in the open channel, with its first
  // message, and opens it
  onStartThread: (
    starter: Message,
    firstMessage: NewMessage
  ) => RequestEffect<Message | null>;
  // Whether the user started the open thread or can edit its parent channel
  canManageThread: boolean;
  onOpenThreadSettings: (thread: ServerThread) => void;
  onOpenDmSettings: (dmChannel: DmChannel) => void;
  onOpenRoute: (route: AppRoute) => void;
  onDeleteChannel: (channel: ServerChannel) => RequestEffect<void>;
  onEditChannel: (channel: ServerChannel) => void;
  // Shown beside the messages when passed, which App does on wide screens
  membersPane: ReactNode;
  // Opens the full-screen members page when there is no members pane. It is
  // absent for a conversation without members.
  onOpenMembers?: () => void;
};

const HEADER_ICON = "size-5 shrink-0 text-muted-foreground";
// Messages load once the reader is this many screens from either end of those
// loaded, so that they're ready before reading reaches them.
const LOAD_AHEAD_SCREENS = 3;
// Unloading keeps this many screens of messages on each side of the view: what
// loads ahead without scrolling, and a screen more so that it doesn't load
// again at once.
const KEEP_SCREENS = LOAD_AHEAD_SCREENS + 1;
// How far below the top of the view a channel opens with its first unread
// message, leaving room for the divider and a little of what was read
const FIRST_UNREAD_OFFSET = 72;
const MEMBERS_PANE_OPEN_KEY = "runelink.demo.members-pane-open";
const MEMBERS_PANE_WIDTH_KEY = "runelink.demo.members-pane-width";
const DEFAULT_MEMBERS_PANE_WIDTH = 240;
const MIN_MEMBERS_PANE_WIDTH = 180;
const MAX_MEMBERS_PANE_WIDTH = 360;

type MembersPaneToggleProps = {
  isOpen: boolean;
  onToggle: () => void;
};

function MembersPaneToggle({ isOpen, onToggle }: MembersPaneToggleProps) {
  const label = isOpen ? "Hide members" : "Show members";

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-9 shrink-0 rounded-full text-muted-foreground"
            onClick={onToggle}
            aria-label={label}
          />
        }
      >
        <PanelRight className="size-4" />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

function loadStoredMembersPaneOpen(): boolean {
  return tryGetItem(MEMBERS_PANE_OPEN_KEY) !== "false";
}

function clampMembersPaneWidth(value: number): number {
  return Math.min(
    MAX_MEMBERS_PANE_WIDTH,
    Math.max(MIN_MEMBERS_PANE_WIDTH, value)
  );
}

function loadStoredMembersPaneWidth(): number {
  const storedWidth = tryGetItem(MEMBERS_PANE_WIDTH_KEY);
  if (storedWidth == null || storedWidth === "") {
    return DEFAULT_MEMBERS_PANE_WIDTH;
  }

  const parsedWidth = Number(storedWidth);
  return Number.isFinite(parsedWidth)
    ? clampMembersPaneWidth(parsedWidth)
    : DEFAULT_MEMBERS_PANE_WIDTH;
}

// Shared, as each message's timestamps are formatted on every render of the
// list, and creating a format is slow
const messageFormatsAtom = Atom.map(hourCycleAtom, (hourCycle) => ({
  time: new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    hourCycle,
  }),
  dateTime: new Intl.DateTimeFormat(undefined, {
    month: "numeric",
    day: "numeric",
    year: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    hourCycle,
  }),
  edited: new Intl.DateTimeFormat(undefined, {
    month: "numeric",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hourCycle,
  }),
}));
type MessageFormats = Atom.Type<typeof messageFormatsAtom>;

function formatMessageTimestamp(
  timestamp: string,
  formats: MessageFormats
): string {
  const value = new Date(timestamp);
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  );
  const startOfTargetDay = new Date(
    value.getFullYear(),
    value.getMonth(),
    value.getDate()
  );
  const dayDifference = Math.round(
    (startOfToday.getTime() - startOfTargetDay.getTime()) / 86_400_000
  );

  const timeLabel = formats.time.format(value);

  if (dayDifference === 0) {
    return timeLabel;
  }

  if (dayDifference === 1) {
    return `Yesterday at ${timeLabel}`;
  }

  return formats.dateTime.format(value);
}

const COMPACT_MESSAGE_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_COMPOSER_HEIGHT = 48;
const MIN_COMPOSER_HEIGHT = 48;
const MAX_COMPOSER_HEIGHT = 220;

function clampComposerHeight(value: number): number {
  return Math.min(MAX_COMPOSER_HEIGHT, Math.max(MIN_COMPOSER_HEIGHT, value));
}

// When a message shows as sent, which admins can choose
function shownTime(message: Message): string {
  return message.displayed_created_at ?? message.created_at;
}

function shouldCompactMessage(
  current: Message,
  previous: Message | undefined,
  isOneToOne: boolean
): boolean {
  if (!previous || (current.reply_to != null && current.reply_to !== "")) {
    return false;
  }

  if (!current.author || !previous.author) {
    // Deleted users' messages have no author. In a one-to-one DM channel,
    // they can only be from the other user.
    if (!isOneToOne || current.author || previous.author) {
      return false;
    }
  } else if (
    current.author.name !== previous.author.name ||
    current.author.host !== previous.author.host
  ) {
    return false;
  }

  if (current.profile?.id !== previous.profile?.id) return false;

  // Shown times can be in another order than messages
  return (
    Math.abs(
      Date.parse(shownTime(current)) - Date.parse(shownTime(previous))
    ) <= COMPACT_MESSAGE_WINDOW_MS
  );
}

function highlightMessage(element: HTMLElement) {
  const highlighted = {
    backgroundColor: "color-mix(in oklab, var(--primary) 14%, transparent)",
  };
  const clear = { backgroundColor: "transparent" };
  const duration = 2167.5;
  const reducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  ).matches;
  element.animate(
    reducedMotion
      ? [
          { ...highlighted, offset: 0 },
          { ...highlighted, offset: 0.8 },
          { ...clear, offset: 1 },
        ]
      : [
          // Pulses last 787.5, 157.5, and 1102.5ms, separated by 60ms gaps.
          { ...highlighted, offset: 0, easing: "steps(1, end)" },
          { ...clear, offset: 787.5 / duration, easing: "steps(1, end)" },
          { ...highlighted, offset: 847.5 / duration, easing: "steps(1, end)" },
          { ...clear, offset: 1005 / duration, easing: "steps(1, end)" },
          { ...highlighted, offset: 1065 / duration },
          { ...highlighted, offset: 1852.5 / duration },
          { ...clear, offset: 1 },
        ],
    { duration, easing: "linear" }
  );
}

// Whether the message is shown to jump to
function jumpToMessage(id: MessageId): boolean {
  const element = document.querySelector<HTMLElement>(
    `#${CSS.escape(`message-${id}`)}`
  );
  if (!element) return false;
  element.scrollIntoView({ block: "center", behavior: "smooth" });
  element.focus({ preventScroll: true });
  highlightMessage(element);
  return true;
}

// The message rows in a list, oldest first, without a post's starter, which
// isn't among the thread's own messages
function messageRows(scroller: HTMLElement): HTMLElement[] {
  return [
    ...scroller.querySelectorAll<HTMLElement>(
      "[data-message-id]:not([data-post-starter] *)"
    ),
  ];
}

const decodeMessageId = Schema.decodeUnknownOption(MessageIdSchema);

// Notes the messages around the view, to unload the rest after a while
function noteViewForUnloading(
  textChannelRef: TextChannelRef | null,
  scroller: HTMLElement,
  hasReaderMoved: boolean
) {
  if (textChannelRef !== null) {
    noteMessagesInView(
      textChannelRef,
      readMessagesInView(scroller),
      hasReaderMoved
    );
  }
}

function idOfRow(row: HTMLElement | undefined): MessageId | null {
  return Option.getOrNull(decodeMessageId(row?.dataset.messageId));
}

// The index of the first row for which `isPast` holds, which holds for every
// row after it, or the row count if none
function firstRowPast(
  rows: readonly HTMLElement[],
  isPast: (rect: DOMRect) => boolean
): number {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const row = rows[middle];
    if (row !== undefined && isPast(row.getBoundingClientRect())) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

// The first message that ends below the top of the view, and how far its top is
// from there. A post's starter stands in only without one, since editing can
// resize the starter without saving its offset again.
function readScrollPosition(scroller: HTMLElement): MessageScrollPosition {
  const { top } = scroller.getBoundingClientRect();
  const rows = messageRows(scroller);
  const row =
    rows[firstRowPast(rows, (rect) => rect.bottom > top)] ??
    scroller.querySelector<HTMLElement>(
      "[data-post-starter] [data-message-id]"
    );
  if (row === null) return null;
  const messageId = idOfRow(row);
  if (messageId === null) return null;
  return { messageId, offset: row.getBoundingClientRect().top - top };
}

// Scrolls a message back to where it was, if it's shown
function restoreScrollPosition(
  scroller: HTMLElement,
  position: NonNullable<MessageScrollPosition>
): boolean {
  const row = scroller.querySelector(
    `[data-message-id="${CSS.escape(position.messageId)}"]`
  );
  if (!row) return false;
  const distance =
    row.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top -
    position.offset;
  // Setting it even to where it is would stop a smooth scroll.
  if (Math.abs(distance) >= 1) scroller.scrollTop += distance;
  return true;
}

// The messages within `KEEP_SCREENS` of the view
function readMessagesInView(scroller: HTMLElement): MessagesInView {
  const rect = scroller.getBoundingClientRect();
  const margin = scroller.clientHeight * KEEP_SCREENS;
  const rows = messageRows(scroller);
  const oldest = firstRowPast(rows, (row) => row.bottom >= rect.top - margin);
  const newest =
    firstRowPast(rows, (row) => row.top > rect.bottom + margin) - 1;
  return {
    oldest: oldest <= 0 ? null : idOfRow(rows[oldest]),
    newest: newest >= rows.length - 1 ? null : idOfRow(rows[newest]),
  };
}

// At an end of the window while there are more messages past it
function MessagesPageStatus({
  hasMore,
  error,
  label,
  className,
  onRetry,
}: {
  hasMore: boolean;
  error: string | null;
  label: string;
  className: string;
  onRetry: () => void;
}) {
  if (!hasMore) return null;
  if (error !== null) {
    return (
      <div
        className={`flex items-center justify-center gap-2 text-sm text-muted-foreground ${className}`}
      >
        {error}
        <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </div>
    );
  }
  return (
    <div
      role="status"
      aria-label={label}
      className={`flex justify-center ${className}`}
    >
      <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
    </div>
  );
}

/**
 * The first of a window's active messages after `after`, unless the window
 * starts past it, when the new messages before it aren't loaded.
 */
function firstNewMessage<Position extends MessagePosition>(
  active: readonly Position[],
  after: MessagePosition | null,
  isAtStart: boolean
): Position | undefined {
  const index = active.findIndex((message) => isLaterPosition(message, after));
  return index > 0 || (index === 0 && isAtStart) ? active[index] : undefined;
}

// Where the messages that were unread on opening the channel start
function NewMessagesDivider() {
  return (
    <div
      role="separator"
      aria-label="New messages"
      data-new-messages-divider
      className="my-2 flex items-center"
    >
      <div className="h-px flex-1 bg-destructive" />
      <span className="rounded-sm bg-destructive px-1 text-[10px] leading-4 font-bold text-white">
        NEW
      </span>
    </div>
  );
}

// A deleted message that started a thread stays, to link to it
function isShownMessage(message: Message): boolean {
  return message.deleted_at === null || message.thread_id !== null;
}

function MessageList({
  conversation,
  messages,
  messageWindow,
  onRetryOlderMessages,
  onRetryNewerMessages,
  isJumpToNewestShown,
  isJumpingToNewest,
  onJumpToNewest,
  onOpenMessage,
  onCancelLinkJump,
  scrollContainerRef,
  contentRef,
  onScroll,
  activeAccount,
  canModerateMessages,
  editingMessage,
  onEditMessage,
  onCancelEdit,
  onDeleteMessage,
  onReply,
  onStartThread,
  onOpenRoute,
  newMessagesAfter,
}: {
  conversation: Conversation;
  messages: readonly Message[];
  messageWindow: MessageWindow | undefined;
  onRetryOlderMessages: () => void;
  onRetryNewerMessages: () => void;
  // Shown while the reader is far from the newest messages
  isJumpToNewestShown: boolean;
  isJumpingToNewest: boolean;
  onJumpToNewest: () => void;
  onOpenMessage: (messageId: MessageId) => void;
  // Stops a slower jump to a linked message once another is shown
  onCancelLinkJump: () => void;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  activeAccount: UserRef | null;
  canModerateMessages: boolean;
  editingMessage: ActiveMessage | null;
  onEditMessage: (message: ActiveMessage) => void;
  onCancelEdit: () => void;
  onDeleteMessage: (message: ActiveMessage) => void;
  onReply?: (message: ActiveMessage) => void;
  onStartThread: (message: ActiveMessage) => void;
  onOpenRoute: (route: AppRoute) => void;
  // The read position the new messages divider follows, if it is shown
  newMessagesAfter: MessagePosition | null | undefined;
}) {
  const handleJumpToMessage = useCallback(
    (id: MessageId) => {
      if (jumpToMessage(id)) {
        onCancelLinkJump();
      } else {
        onOpenMessage(id);
      }
    },
    [onCancelLinkJump, onOpenMessage]
  );
  const handleOpenLink = useCallback(
    (route: AppRoute) => {
      // Opening the link the page is on moves to its message again
      if (
        "messageId" in route &&
        route.messageId !== undefined &&
        getAppRoutePath(route) ===
          window.location.pathname + window.location.search
      ) {
        handleJumpToMessage(route.messageId);
      } else {
        onOpenRoute(route);
      }
    },
    [handleJumpToMessage, onOpenRoute]
  );

  const isOneToOne =
    conversation.kind === "dm" && conversation.dmChannel.kind === "one_to_one";
  const activeMessages = messages.filter(
    (message): message is ActiveMessage => message.deleted_at === null
  );
  const channel = conversation.kind === "channel" ? conversation.channel : null;
  const shownMessages = messages.filter(isShownMessage);
  // Messages that started threads, which head a group of their own, so that
  // their thread's line comes from their author
  const threads = useAtomValue(threadsAtom);
  const messageFormats = useAtomValue(messageFormatsAtom);
  const starterIds = useMemo(
    () =>
      new Set(
        channel === null
          ? []
          : threadsOfChannel(threads, serverRefOf(channel), channel.id).map(
              (thread) => thread.starter_message_id
            )
      ),
    [threads, channel]
  );
  const isStarter = (message: Message) =>
    channel !== null &&
    (message.thread_id !== null || starterIds.has(message.id));
  const firstNewId =
    newMessagesAfter === undefined
      ? undefined
      : firstNewMessage(
          activeMessages,
          newMessagesAfter,
          // No divider above the first loaded message
          false
        )?.id;

  const rowProps = {
    conversation,
    onJumpToMessage: handleJumpToMessage,
    onCancelEdit,
    onDeleteMessage,
    onStartThread,
    onOpenRoute,
  };
  const editedIn: "row" | "composer" = useIsTouchInput() ? "composer" : "row";
  const messageProps = (message: ActiveMessage) => ({
    message,
    compactTimestamp: messageFormats.time.format(new Date(shownTime(message))),
    fullTimestamp: formatMessageTimestamp(shownTime(message), messageFormats),
    timestampTitle:
      message.displayed_created_at === null
        ? undefined
        : `Shown as sent ${messageFormats.edited.format(new Date(message.displayed_created_at))}\nSent ${messageFormats.edited.format(new Date(message.created_at))}`,
    editedTimestamp:
      message.edited_at === null
        ? null
        : messageFormats.edited.format(new Date(message.edited_at)),
    canDeleteMessage:
      canModerateMessages ||
      (Boolean(activeAccount) &&
        Boolean(message.author) &&
        sameUserRef(activeAccount, message.author)),
    editedIn: editingMessage?.id === message.id ? editedIn : null,
  });

  // At the start of a thread, the message it started from. It shows before the
  // window loads too, such as while offline, to keep the reader's place in it.
  let threadStart: ReactNode = null;
  if (conversation.kind === "thread" && messageWindow?.before == null) {
    threadStart =
      conversation.channel.kind === "forum" ? (
        <PostStarter
          thread={conversation.thread}
          renderMessage={(message, isLoaded) => (
            <MessageListItem
              {...rowProps}
              {...messageProps(message)}
              isCompact={false}
              leadingMessageOffset={false}
              onEdit={isLoaded ? onEditMessage : undefined}
            />
          )}
        />
      ) : (
        <ThreadStarterMessage
          thread={conversation.thread}
          channel={conversation.channel}
          onOpenRoute={onOpenRoute}
        />
      );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollContainerRef}
        data-message-scroll
        onScroll={onScroll}
        // Reversed, so its scroll position counts from the bottom: messages
        // loading above don't move the view, and the view stays at the newest
        // messages as they arrive or the pane resizes.
        className="flex flex-1 flex-col-reverse overflow-y-auto px-4 pt-5 pb-6 [overflow-anchor:none] sm:px-6"
      >
        <div ref={contentRef} className="mb-auto flex flex-col gap-1">
          <MessagesPageStatus
            hasMore={messageWindow?.before != null}
            error={messageWindow?.olderError ?? null}
            label="Loading older messages"
            className="pb-3"
            onRetry={onRetryOlderMessages}
          />
          <OpenLinkContext value={handleOpenLink}>
            {threadStart}
            {shownMessages.map((message, index) => {
              if (message.deleted_at !== null) {
                return channel === null ? null : (
                  <div key={message.id} className="mt-3 px-3 py-1.5 pl-[64px]">
                    <p className="text-sm italic text-muted-foreground">
                      Original message was deleted
                    </p>
                    <ThreadStarterCard
                      channel={channel}
                      message={message}
                      onOpenRoute={onOpenRoute}
                    />
                  </div>
                );
              }
              const shownBefore = shownMessages[index - 1];
              const previous =
                shownBefore?.deleted_at === null ? shownBefore : undefined;
              const isFirstNew = message.id === firstNewId;
              const isCompact =
                !isFirstNew &&
                !isStarter(message) &&
                (previous === undefined || !isStarter(previous)) &&
                shouldCompactMessage(message, previous, isOneToOne);
              // The divider spaces the first new message itself
              const leadingMessageOffset =
                !isCompact && index > 0 && !isFirstNew;

              return (
                <Fragment key={message.id}>
                  {isFirstNew ? <NewMessagesDivider /> : null}
                  <MessageListItem
                    {...rowProps}
                    {...messageProps(message)}
                    isCompact={isCompact}
                    leadingMessageOffset={leadingMessageOffset}
                    onReply={onReply}
                    onEdit={onEditMessage}
                  />
                </Fragment>
              );
            })}
          </OpenLinkContext>
          <MessagesPageStatus
            hasMore={messageWindow?.after != null}
            error={messageWindow?.newerError ?? null}
            label="Loading newer messages"
            className="pt-3"
            onRetry={onRetryNewerMessages}
          />
        </div>
      </div>
      {isJumpToNewestShown ? (
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className="absolute right-4 bottom-3 z-20 size-9 rounded-full border-border shadow-md sm:right-6"
          aria-label="Jump to the newest messages"
          disabled={isJumpingToNewest}
          onClick={onJumpToNewest}
        >
          {isJumpingToNewest ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : (
            <ArrowDown className="size-4" />
          )}
        </Button>
      ) : null}
    </div>
  );
}

// Keyed by its conversation, so an open menu never carries over to another
// conversation
function ConversationHeader({
  parent,
  actions,
  icon,
  title,
  onTitleClick,
  renderMenu,
  isMenuAlwaysShown = false,
  hasMembersPane,
  isMembersPaneOpen,
  onDeselectChannel,
  onOpenMembers,
  onToggleMembersPane,
}: {
  // Shown before the title, such as a thread's parent channel
  parent?: ReactNode;
  // Shown beside the title, such as to go to the next post
  actions?: ReactNode;
  icon: ReactNode;
  title: string;
  onTitleClick?: () => void;
  renderMenu: (menu: ReturnType<typeof useContextActionsMenu>) => ReactNode;
  // Otherwise only on mobile, as the sidebar has the menu elsewhere
  isMenuAlwaysShown?: boolean;
  hasMembersPane: boolean;
  isMembersPaneOpen: boolean;
  onDeselectChannel: () => void;
  onOpenMembers?: () => void;
  onToggleMembersPane: () => void;
}) {
  const channelMenu = useContextActionsMenu();
  return (
    <div className="flex min-h-9 min-w-0 items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-ml-2 size-9 shrink-0 rounded-full sm:hidden"
          onClick={onDeselectChannel}
          aria-label="Back to channels"
        >
          <ArrowLeft className="size-4" />
        </Button>
        {parent}
        {icon}
        <h1
          {...channelMenu.targetProps}
          className="truncate text-xl font-semibold text-foreground"
        >
          {onTitleClick ? (
            <HeaderTitleButton title={title} onClick={onTitleClick} />
          ) : (
            title
          )}
        </h1>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {actions}
        {hasMembersPane || onOpenMembers === undefined ? null : (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-9 rounded-full"
            onClick={onOpenMembers}
            aria-label="Show members"
          >
            <Users className="size-4" />
          </Button>
        )}
        {hasMembersPane && !isMembersPaneOpen ? (
          <MembersPaneToggle isOpen={false} onToggle={onToggleMembersPane} />
        ) : null}
        <div className={cn(!isMenuAlwaysShown && "sm:hidden")}>
          {renderMenu(channelMenu)}
        </div>
      </div>
    </div>
  );
}

// Select a primitive or an existing reference, never a new object, or the
// component renders again on every change
function useComposerValue<A>(
  channelKey: ResourceKey<TextChannelId> | null,
  select: (state: ChannelComposerState) => A
): A {
  return useAtomValue(messageComposerAtom, (byChannelKey) =>
    select(
      channelKey === null
        ? EMPTY_COMPOSER
        : (byChannelKey[channelKey] ?? EMPTY_COMPOSER)
    )
  );
}

export function MessagesPane({
  conversation,
  targetMessageId,
  isSidebarLoading,
  sidebarError,
  emptyState,
  activeAccount,
  canModerateMessages,
  canDeleteChannel,
  onDeselectChannel,
  onStartThread,
  canManageThread,
  onOpenThreadSettings,
  onOpenDmSettings,
  onOpenRoute,
  onDeleteChannel,
  onEditChannel,
  membersPane,
  onOpenMembers,
}: MessagesPaneProps) {
  // By host and ID, since the conversation changes with its members too
  const { host: textChannelHost = null, id: textChannelId = null } =
    conversation ? conversationTextChannelRef(conversation) : {};
  const textChannelRef = useMemo(
    () =>
      textChannelHost === null || textChannelId === null
        ? null
        : { host: textChannelHost, id: textChannelId },
    [textChannelHost, textChannelId]
  );
  const {
    messages: selectedMessages,
    messageWindow,
    messageJump,
    isLoading: isMessagesLoading,
    error: messagesError,
    openTarget,
  } = useOpenMessages(textChannelRef, targetMessageId);
  const selectedChannelKey = textChannelRef
    ? resourceKey(textChannelRef)
    : null;
  // Another channel's messages render after the rest of the pane, which
  // shows it at once. The first channel's don't wait, since each server that
  // loads meanwhile would start them over.
  const shownMessagesKey =
    useDeferredValue(selectedChannelKey) ?? selectedChannelKey;
  const [channelPendingDelete, setChannelPendingDelete] =
    useState<ServerChannel | null>(null);
  const [messagePendingDelete, setMessagePendingDelete] =
    useState<ActiveMessage | null>(null);
  const [threadPendingDelete, setThreadPendingDelete] =
    useState<ServerThread | null>(null);
  const [isMembersPaneOpen, setIsMembersPaneOpen] = useState(() =>
    loadStoredMembersPaneOpen()
  );
  const [membersPaneWidth, setMembersPaneWidth] = useState(() =>
    loadStoredMembersPaneWidth()
  );
  const hasMembersPane = Boolean(membersPane);
  const isMembersPaneShown = hasMembersPane && isMembersPaneOpen;
  const editingMessage = useComposerValue(
    selectedChannelKey,
    (state) => state.editing?.message ?? null
  );
  const isTouchInput = useIsTouchInput();
  const focusedInput = useComposerValue(
    selectedChannelKey,
    (state) => state.focusedInput
  );
  const composerTarget = useComposerValue(
    selectedChannelKey,
    (state) => state.target
  );
  const isSending = useComposerValue(
    selectedChannelKey,
    (state) => state.sending !== null
  );
  const sendError = useComposerValue(
    selectedChannelKey,
    (state) => state.sendError
  );
  // As loaded, so that it shows edits and deletion
  const targetMessage =
    composerTarget === null
      ? undefined
      : (selectedMessages.find(
          (message) => message.id === composerTarget.message.id
        ) ?? composerTarget.message);
  const targetAuthorName = useAuthorName(targetMessage ?? null);
  const isStartingThread = composerTarget?.kind === "thread";

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Stable callbacks for the memoized message rows
  const startEditing = useCallback(
    (message: ActiveMessage) => {
      if (selectedChannelKey === null) return;
      updateChannel(selectedChannelKey, (state) =>
        // Editing it again keeps what was typed. An edit being saved stays
        // too, since that may fail.
        state.editing?.isSaving === true ||
        state.editing?.message.id === message.id
          ? state
          : {
              ...state,
              focusedInput: "edit",
              editing: {
                session: {},
                message,
                body: message.body,
                attachments: message.attachments,
                selection: null,
                isSaving: false,
                error: null,
              },
            }
      );
      if (isTouchInput) textareaRef.current?.focus();
    },
    [isTouchInput, selectedChannelKey]
  );

  const setComposerTarget = useCallback(
    (target: ComposerTarget | null) => {
      if (selectedChannelKey !== null) {
        updateChannel(selectedChannelKey, (state) => ({
          ...state,
          target,
          // It takes the input from an open edit, unless the edit is being
          // saved, since that may fail
          editing:
            isTouchInput && state.editing?.isSaving !== true
              ? null
              : state.editing,
        }));
      }
    },
    [isTouchInput, selectedChannelKey]
  );

  function setSendError(message: string | null) {
    if (selectedChannelKey !== null) {
      updateChannel(selectedChannelKey, (state) => ({
        ...state,
        sendError: message,
      }));
    }
  }

  const [composerHeight, setComposerHeight] = useState(DEFAULT_COMPOSER_HEIGHT);
  const focusComposer = useCallback(() => {
    textareaRef.current?.focus({ preventScroll: true });
  }, []);
  const replyToMessage = useCallback(
    (message: ActiveMessage) => {
      setComposerTarget({ kind: "reply", message });
      textareaRef.current?.focus();
    },
    [setComposerTarget]
  );
  const startThreadFrom = useCallback(
    (message: ActiveMessage) => {
      setComposerTarget({ kind: "thread", message });
      textareaRef.current?.focus();
    },
    [setComposerTarget]
  );
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollToBottomOnEditRef = useRef(false);
  const hasRestoredScrollRef = useRef(false);
  const previousTargetMessageIdRef = useRef(targetMessageId);
  const previousChannelKeyRef = useRef<ResourceKey<TextChannelId> | null>(null);
  // Whether the channel decided where to open, once each time it opens
  const hasOpenedRef = useRef(false);
  const messageContentRef = useRef<HTMLDivElement | null>(null);
  const [isFarFromNewest, setIsFarFromNewest] = useState(false);

  const canCompose =
    conversation !== null && (sidebarError == null || sidebarError === "");
  // The window reaches the newest message
  const isAtPresent = messageWindow?.after == null;
  const isJumpingToPresent = messageJump?.target === null;
  const hasTarget = targetMessageId != null && targetMessageId !== "";
  // The window moves to it
  const isFindingLinkedMessage =
    hasTarget && messageJump?.target === targetMessageId;

  const isReplyDeleted =
    targetMessage !== undefined && targetMessage.deleted_at !== null;
  const deletedTargetHint = isStartingThread
    ? "Original message was deleted. Cancel to send without starting a thread."
    : "Original message was deleted. Cancel to send without replying.";

  // The message list is reversed, so its scroll position is 0 at the bottom
  // and negative above it.
  const isAtBottom = useCallback(
    (element: HTMLDivElement): boolean => element.scrollTop >= -32,
    []
  );

  const scrollToBottom = useCallback(() => {
    const element = scrollContainerRef.current;
    if (!element) return;

    element.scrollTop = 0;
  }, []);

  useLayoutEffect(() => {
    if (editingMessage && scrollToBottomOnEditRef.current) {
      scrollToBottomOnEditRef.current = false;
      scrollToBottom();
    }
  }, [editingMessage, scrollToBottom]);

  useEffect(() => {
    if (sendError == null || sendError === "") return undefined;

    if (selectedChannelKey === null) return undefined;
    const timeoutId = window.setTimeout(() => {
      updateChannel(selectedChannelKey, (state) => ({
        ...state,
        sendError: null,
      }));
    }, 4000);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [sendError, selectedChannelKey]);

  useEffect(() => {
    if (
      !canCompose ||
      isSending ||
      (focusedInput === "edit" && editingMessage)
    ) {
      return;
    }

    if (
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 639px)").matches
    ) {
      return;
    }

    textareaRef.current?.focus();
  }, [
    canCompose,
    isSending,
    focusedInput,
    editingMessage,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Refocus the composer on channel navigation.
    selectedChannelKey,
  ]);

  useEffect(() => {
    trySetItem(MEMBERS_PANE_WIDTH_KEY, String(membersPaneWidth));
  }, [membersPaneWidth]);

  useLayoutEffect(() => {
    if (previousChannelKeyRef.current === selectedChannelKey) {
      return;
    }

    previousChannelKeyRef.current = selectedChannelKey;
    hasRestoredScrollRef.current = false;
    // Each time a channel opens, it decides where to open again
    hasOpenedRef.current = false;
    setIsFarFromNewest(false);
    setMessagePendingDelete(null);
  }, [selectedChannelKey]);

  useLayoutEffect(() => {
    if (previousTargetMessageIdRef.current === targetMessageId) return;
    previousTargetMessageIdRef.current = targetMessageId;
    hasRestoredScrollRef.current = false;
  }, [targetMessageId]);

  // The window moving to the linked message scrolls to it once it lands.
  // Until then the reader's place is kept, to go back to if it fails.
  useLayoutEffect(() => {
    if (isFindingLinkedMessage) hasRestoredScrollRef.current = false;
  }, [isFindingLinkedMessage]);
  const isTrackingReader = () =>
    hasRestoredScrollRef.current || isFindingLinkedMessage;

  // Where the messages unread on opening the channel start, until the reader
  // scrolls past it
  const newMessages = useAtomValue(newMessagesAtom);
  const newMessagesAfter =
    newMessages !== null && newMessages.textChannelKey === selectedChannelKey
      ? newMessages.after
      : undefined;
  const isReadPositionsLoaded = useAtomValue(
    readPositionsAtom,
    (state) => state.isLoaded
  );

  const isFirstUnreadRequested =
    useAtomValue(firstUnreadRequestAtom) === selectedChannelKey &&
    selectedChannelKey !== null;

  // Opening a channel with unread messages opens at the first of them, below
  // a divider, unless it opens at a linked message. The channel is marked
  // read right away. A request to show the first unread message opens it
  // again. This runs before the restore effect below, which does the
  // scrolling.
  useLayoutEffect(() => {
    if (isFirstUnreadRequested) hasOpenedRef.current = false;
    if (
      textChannelRef === null ||
      selectedChannelKey === null ||
      hasOpenedRef.current ||
      !isReadPositionsLoaded ||
      isMessagesLoading ||
      messageWindow === undefined
    ) {
      return;
    }
    hasOpenedRef.current = true;
    showFirstUnread(null);
    const summary =
      getState(readPositionsAtom).summaryByTextChannelKey[selectedChannelKey];
    // Not in a hidden tab, such as one restored in the background
    if (
      summary?.latest_message != null &&
      document.visibilityState === "visible"
    ) {
      void runPromise(markRead(textChannelRef, summary.latest_message));
    }
    if (summary === undefined || summary.unread_count === 0) {
      setNewMessages(null);
      return;
    }
    // None if nothing has been read
    const readMessage = summary.read_message;
    setNewMessages({ textChannelKey: selectedChannelKey, after: readMessage });
    // Positions that load after the reader moved away from where the view
    // opened leave the view where they are
    if (
      hasTarget ||
      (!isFirstUnreadRequested &&
        hasRestoredScrollRef.current &&
        getState(messageScrollAtom)[selectedChannelKey] != null)
    ) {
      return;
    }
    const active = selectedMessages.filter(
      (message) => message.deleted_at === null
    );
    const firstUnread = firstNewMessage(
      active,
      readMessage,
      messageWindow.before === null
    );
    if (firstUnread !== undefined) {
      setScrollPosition(selectedChannelKey, {
        messageId: firstUnread.id,
        offset: FIRST_UNREAD_OFFSET,
      });
      hasRestoredScrollRef.current = false;
      return;
    }
    // A channel that was never read opens at its newest messages
    if (readMessage === null) return;
    // The first unread message isn't loaded yet, so the view keeps to the
    // read message, half as far down so the divider below it shows too, as
    // the messages around it load
    setScrollPosition(selectedChannelKey, {
      messageId: readMessage.id,
      offset: FIRST_UNREAD_OFFSET / 2,
    });
    hasRestoredScrollRef.current = false;
    void runPromise(moveWindowToMessage(textChannelRef, readMessage.id));
  }, [
    hasTarget,
    isFirstUnreadRequested,
    isMessagesLoading,
    isReadPositionsLoaded,
    messageWindow,
    selectedChannelKey,
    selectedMessages,
    textChannelRef,
  ]);

  function loadOlderMessages() {
    if (textChannelRef === null) return;
    // The store shows the error above the messages.
    void runPromise(fetchOlderMessages(textChannelRef).pipe(Effect.ignore));
  }

  function loadNewerMessages() {
    if (textChannelRef === null) return;
    // The store shows the error below the messages.
    void runPromise(fetchNewerMessages(textChannelRef).pipe(Effect.ignore));
  }

  // Opens a message that isn't shown, such as a reply's original. Opening it
  // again, such as after it unloads or fails to load, moves to it again.
  // Stable for the memoized message rows.
  const openMessage = useCallback(
    (messageId: MessageId) => {
      if (!conversation) return;
      onOpenRoute({ ...conversationRoute(conversation), messageId });
      openTarget(messageId);
    },
    [conversation, onOpenRoute, openTarget]
  );

  // Whether the pane shows the channel's messages, rather than an error or
  // a loading screen
  const isShowingMessages =
    (sidebarError == null || sidebarError === "") &&
    !isSidebarLoading &&
    (messagesError == null || messagesError === "") &&
    !(isMessagesLoading && selectedMessages.length === 0);
  useEffect(() => {
    if (!isShowingMessages) return undefined;
    setOpenTextChannel(selectedChannelKey);
    return () => {
      setOpenTextChannel(null);
    };
  }, [isShowingMessages, selectedChannelKey]);

  // Marks the newest messages read while the reader follows them
  const markFollowedRead = useCallback(() => {
    const element = scrollContainerRef.current;
    const newest = Option.getOrUndefined(
      Arr.findLast(selectedMessages, (message) => message.deleted_at === null)
    );
    if (
      textChannelRef === null ||
      element === null ||
      newest === undefined ||
      !isAtPresent ||
      !isAtBottom(element) ||
      document.visibilityState !== "visible" ||
      !hasOpenedRef.current
    ) {
      return;
    }
    void runPromise(markRead(textChannelRef, newest));
  }, [isAtBottom, isAtPresent, selectedMessages, textChannelRef]);

  useEffect(() => {
    markFollowedRead();
    document.addEventListener("visibilitychange", markFollowedRead);
    return () => {
      document.removeEventListener("visibilitychange", markFollowedRead);
    };
  }, [markFollowedRead]);

  // Scrolling past the divider ends it
  function dismissPassedDivider(element: HTMLDivElement) {
    if (newMessagesAfter === undefined) return;
    const divider = element.querySelector("[data-new-messages-divider]");
    if (
      divider !== null &&
      divider.getBoundingClientRect().bottom <
        element.getBoundingClientRect().top
    ) {
      setNewMessages(null);
    }
  }

  // Notes where the reader is: to keep it as messages load or unload, and to
  // restore it on coming back. At the bottom of the newest messages, it's
  // null, and the reader follows new ones.
  const recordScrollPosition = useCallback(
    (element: HTMLDivElement) => {
      if (selectedChannelKey === null) return;
      setScrollPosition(
        selectedChannelKey,
        isAtBottom(element) && isAtPresent ? null : readScrollPosition(element)
      );
    },
    [isAtBottom, isAtPresent, selectedChannelKey]
  );

  // Runs after every render because the scroll container can mount without any
  // of the values read here changing (e.g. once the sidebar finishes loading).
  useLayoutEffect(() => {
    if (
      selectedChannelKey === null ||
      isMessagesLoading ||
      (hasTarget && (messageWindow === undefined || isFindingLinkedMessage)) ||
      hasRestoredScrollRef.current ||
      // The window moving to the first unread message, from the store since
      // it can start in this commit, restores once it lands
      getState(messagesAtom).jumpByTextChannelKey[selectedChannelKey]?.target !=
        null
    ) {
      return;
    }

    const element = scrollContainerRef.current;
    if (!element) return;

    const target =
      targetMessageId != null && targetMessageId !== ""
        ? document.querySelector<HTMLElement>(
            `#${CSS.escape(`message-${targetMessageId}`)}`
          )
        : null;
    // Read here rather than followed, since saving it on every scroll would
    // otherwise render all the messages again
    const savedPosition = getState(messageScrollAtom)[selectedChannelKey];
    if (target && element.contains(target)) {
      element.scrollTo({
        top:
          element.scrollTop +
          target.getBoundingClientRect().top -
          element.getBoundingClientRect().top -
          (element.clientHeight - target.offsetHeight) / 2,
        behavior: "instant",
      });
      highlightMessage(target);
    } else if (
      savedPosition == null ||
      !restoreScrollPosition(element, savedPosition)
    ) {
      scrollToBottom();
    }

    recordScrollPosition(element);
    noteViewForUnloading(textChannelRef, element, true);
    hasRestoredScrollRef.current = true;
  });

  // Keeps the reader in place as messages load or unload around them, or at
  // the newest messages as new ones arrive
  useLayoutEffect(() => {
    const element = scrollContainerRef.current;
    if (
      selectedChannelKey === null ||
      element === null ||
      !(hasRestoredScrollRef.current || isFindingLinkedMessage)
    ) {
      return;
    }
    const position = getState(messageScrollAtom)[selectedChannelKey];
    if (position == null) {
      scrollToBottom();
    } else {
      restoreScrollPosition(element, position);
    }
    // Recorded below. Messages loading or arriving don't move the reader.
    noteViewForUnloading(textChannelRef, element, false);
  }, [
    isFindingLinkedMessage,
    scrollToBottom,
    selectedChannelKey,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Runs as messages load, unload, or arrive.
    selectedMessages,
    // The list mounts after the rest of the pane
    shownMessagesKey,
    textChannelRef,
  ]);

  // Loads that are already running are shared.
  function loadMessagesIfNeeded() {
    const element = scrollContainerRef.current;
    if (element === null || !isTrackingReader()) return;
    const screensAhead = element.clientHeight * LOAD_AHEAD_SCREENS;
    if (
      messageWindow?.before != null &&
      messageWindow.olderError === null &&
      element.scrollHeight - element.clientHeight + element.scrollTop <
        screensAhead
    ) {
      loadOlderMessages();
    }
    if (
      messageWindow?.after != null &&
      messageWindow.newerError === null &&
      -element.scrollTop < screensAhead
    ) {
      loadNewerMessages();
    }
  }

  function handleMessagesScroll() {
    if (selectedChannelKey === null) return;

    const element = scrollContainerRef.current;
    if (!element) return;

    setIsFarFromNewest(-element.scrollTop > element.clientHeight);
    // Scrolling before the reader's place is restored, such as while a
    // channel's first messages load, would replace it.
    if (isTrackingReader()) {
      recordScrollPosition(element);
      noteViewForUnloading(textChannelRef, element, true);
      dismissPassedDivider(element);
      markFollowedRead();
    }
    loadMessagesIfNeeded();
  }

  // Going to a message that's shown replaces a slower jump to a linked one,
  // which would move the window away, and keeps the view from going back to
  // the link once it's cancelled.
  const handleCancelLinkJump = useCallback(() => {
    if (textChannelRef === null) return;
    cancelJumpToMessage(textChannelRef);
    hasRestoredScrollRef.current = true;
  }, [textChannelRef]);

  function handleJumpToNewest() {
    if (isAtPresent) {
      handleCancelLinkJump();
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    // Jumping past the divider ends it, though it never scrolls past
    setNewMessages(null);
    if (textChannelRef !== null) jumpTo(textChannelRef, null);
  }

  // After the effects above, which may have scrolled. Every commit and scroll
  // saves the reader's place, so it's saved when they leave.
  useLayoutEffect(() => {
    const element = scrollContainerRef.current;
    if (!element) {
      // Such as while the servers load again, after which it's restored
      hasRestoredScrollRef.current = false;
      return;
    }
    if (isTrackingReader()) recordScrollPosition(element);
  });

  // Messages may be needed without scrolling, such as when the loaded ones
  // don't reach far enough past the view.
  useEffect(() => {
    loadMessagesIfNeeded();
  });

  async function handleSubmit() {
    if (
      !canCompose ||
      !activeAccount ||
      textChannelRef === null ||
      selectedChannelKey === null ||
      isSending
    ) {
      return;
    }
    const {
      draft,
      files,
      attempt: lastAttempt,
    } = getComposer(selectedChannelKey);
    const nextBody = draft.trim();
    if (!nextBody && files.length === 0) return;

    if (isReplyDeleted) {
      setSendError(deletedTargetHint);
      return;
    }
    const sending = {};
    const attempt = nextAttempt(lastAttempt, nextBody, files, composerTarget);
    updateChannel(selectedChannelKey, (state) => ({
      ...state,
      attempt,
      sending,
      sendError: null,
    }));

    // The draft is kept, so it can be sent again
    const channelKey = selectedChannelKey;
    function fail(message: string) {
      updateChannel(channelKey, (state) =>
        state.sending === sending
          ? { ...state, sending: null, sendError: message }
          : state
      );
    }
    await runPromise(
      sendWithFiles(
        textChannelRef,
        files,
        (attachments): RequestEffect<Message | null> => {
          const message = {
            author: activeAccount,
            body: nextBody,
            attachments,
            idempotency_key: attempt.key,
          };
          return isStartingThread && targetMessage
            ? onStartThread(targetMessage, message)
            : createMessage(textChannelRef, {
                ...message,
                reply_to: targetMessage?.id ?? null,
              });
        }
      ).pipe(
        Effect.match({
          onSuccess: () => {
            noteMessageSent(textChannelRef);
            // Sent messages show at the newest, unless the reader has moved
            // to another channel since
            if (
              previousChannelKeyRef.current === selectedChannelKey &&
              getState(messagesAtom).windowByTextChannelKey[selectedChannelKey]
                ?.after != null
            ) {
              jumpTo(textChannelRef, null);
            }
            updateChannel(selectedChannelKey, (state) =>
              state.sending === sending
                ? {
                    ...state,
                    draft: "",
                    selection: null,
                    files: [],
                    target: null,
                    attempt: null,
                    sending: null,
                  }
                : state
            );
          },
          onFailure: (failure) => {
            const message = requestFailureMessage(failure);
            fail(message);
          },
        }),
        Effect.catchDefect((defect) =>
          Effect.sync(() => {
            reportRunelinkFailure("error", "Unexpected send failure", defect);
            fail("Failed to send message");
          })
        )
      )
    );
  }

  async function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "ArrowUp" &&
      !event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.nativeEvent.isComposing &&
      event.currentTarget.value === "" &&
      !editingMessage &&
      isAtPresent
    ) {
      const latest = Arr.reverse(selectedMessages).find(
        (message) => message.deleted_at === null
      );
      if (
        latest &&
        latest.deleted_at === null &&
        latest.author &&
        activeAccount &&
        sameUserRef(activeAccount, latest.author)
      ) {
        event.preventDefault();
        scrollToBottomOnEditRef.current = true;
        startEditing(latest);
      }
      return;
    }
    if (event.key === "Escape") {
      setComposerTarget(null);
      return;
    }
    if (!isSubmitKey(event)) return;

    event.preventDefault();
    await handleSubmit();
  }

  function handleFormSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void handleSubmit();
  }

  function handleToggleMembersPane() {
    const nextIsOpen = !isMembersPaneOpen;
    setIsMembersPaneOpen(nextIsOpen);
    window.localStorage.setItem(MEMBERS_PANE_OPEN_KEY, String(nextIsOpen));
  }

  function handleMembersPaneResizeStart(
    event: React.PointerEvent<HTMLButtonElement>
  ) {
    event.preventDefault();

    const startX = event.clientX;
    const startWidth = membersPaneWidth;

    // The pane is on the right, so dragging left widens it
    function handlePointerMove(pointerEvent: PointerEvent) {
      setMembersPaneWidth(
        clampMembersPaneWidth(startWidth - (pointerEvent.clientX - startX))
      );
    }

    function handlePointerUp() {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
  }

  function handleComposerResizeStart(
    event: React.PointerEvent<HTMLButtonElement>
  ) {
    event.preventDefault();

    const startY = event.clientY;
    const startHeight = composerHeight;

    function handlePointerMove(pointerEvent: PointerEvent) {
      setComposerHeight(
        clampComposerHeight(startHeight - (pointerEvent.clientY - startY))
      );
    }

    function handlePointerUp() {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
  }

  function getHeaderContent(openConversation: Conversation) {
    if (openConversation.kind === "dm") {
      const { dmChannel, name, avatarUsers } = openConversation;
      const avatar = (
        <DmAvatar
          kind={dmChannel.kind}
          users={avatarUsers}
          cutoutClassName="bg-background"
        />
      );
      return {
        // Spaced further than an icon, since its badge sticks out
        icon: (
          <div className="mr-1 shrink-0">
            {dmChannel.kind === "one_to_one" ? (
              <DmUserAvatarButton
                userRef={otherDmUserRef(dmChannel, activeAccount)}
              >
                {avatar}
              </DmUserAvatarButton>
            ) : (
              avatar
            )}
          </div>
        ),
        title: name,
        onTitleClick: () => {
          onOpenDmSettings(dmChannel);
        },
        renderMenu: (menu: ReturnType<typeof useContextActionsMenu>) => (
          <DmActionsMenu
            contextMenu={menu}
            dmChannel={dmChannel}
            name={name}
            forceVisible
            onOpenSettings={onOpenDmSettings}
          />
        ),
      };
    }
    if (openConversation.kind === "thread") {
      const { thread, channel } = openConversation;
      const parentRoute = getContentRoute(serverRefOf(channel), channel.id);
      const isPost = channel.kind === "forum";
      const ParentIcon = isPost ? MessagesSquare : Hash;
      // In place of the parent, which is hidden on mobile
      const MobileIcon = isPost ? MessagesSquare : MessageSquareText;
      return {
        parent: (
          <>
            <ParentIcon className={cn(HEADER_ICON, "hidden sm:block")} />
            <NavigationLink
              href={getAppRoutePath(parentRoute)}
              onNavigate={() => {
                onOpenRoute(parentRoute);
              }}
              className="hidden max-w-40 shrink-0 truncate rounded-sm text-xl font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:block"
            >
              {channel.title}
            </NavigationLink>
            <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" />
          </>
        ),
        // For one render after opening another thread, the channel can still be
        // the one shown before it
        actions:
          isPost && isThreadOf(thread, serverRefOf(channel), channel.id) ? (
            <PostNavigation
              // Its list and finding the next post are for the one it started from
              key={resourceKey(thread)}
              channel={channel}
              thread={thread}
              onOpenRoute={onOpenRoute}
            />
          ) : null,
        icon: <MobileIcon className={cn(HEADER_ICON, "sm:hidden")} />,
        title: threadTitle(thread),
        onTitleClick: canManageThread
          ? () => {
              onOpenThreadSettings(thread);
            }
          : undefined,
        // Posts aren't in the sidebar
        isMenuAlwaysShown: isPost,
        renderMenu: (menu: ReturnType<typeof useContextActionsMenu>) => (
          <ThreadActionsMenu
            contextMenu={menu}
            thread={thread}
            canManage={canManageThread}
            isPost={isPost}
            forceVisible
            onOpenSettings={onOpenThreadSettings}
            // Posts' creators can delete them too
            onDelete={
              isPost && canManageThread
                ? (post) => {
                    setThreadPendingDelete(post);
                  }
                : undefined
            }
          />
        ),
      };
    }
    const { channel } = openConversation;
    return {
      icon: <Hash className={HEADER_ICON} />,
      title: channel.title,
      onTitleClick: () => {
        onEditChannel(channel);
      },
      renderMenu: (menu: ReturnType<typeof useContextActionsMenu>) => (
        <ChannelActionsMenu
          contextMenu={menu}
          channel={channel}
          canDeleteChannel={canDeleteChannel}
          forceVisible
          onEditChannel={onEditChannel}
          onDeleteChannel={setChannelPendingDelete}
        />
      ),
    };
  }

  function renderConversation() {
    if (sidebarError != null && sidebarError !== "") {
      return (
        <div className="flex flex-1 items-center justify-center px-6">
          <div className="max-w-md rounded-3xl border border-destructive/20 bg-destructive/5 p-6 text-center">
            <ServerCrash className="mx-auto size-10 text-destructive" />
            <h2 className="mt-4 text-lg font-semibold">
              Unable to load your servers
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">{sidebarError}</p>
          </div>
        </div>
      );
    }
    if (isSidebarLoading) {
      return (
        <div className="flex flex-1 items-center justify-center px-6">
          <div className="rounded-3xl border border-border/70 bg-background/80 px-6 py-5 text-center shadow-sm backdrop-blur">
            <p className="text-sm font-medium text-foreground">
              Loading your servers...
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Fetching channels and getting your workspace ready.
            </p>
          </div>
        </div>
      );
    }
    if (!conversation) {
      return (
        <div className="flex flex-1 items-center justify-center px-6">
          <div className="max-w-md rounded-3xl border border-border/70 bg-background/80 p-6 text-center shadow-sm backdrop-blur">
            <h2 className="text-lg font-semibold">{emptyState.title}</h2>
            {emptyState.description === undefined ? null : (
              <p className="mt-2 text-sm text-muted-foreground">
                {emptyState.description}
              </p>
            )}
          </div>
        </div>
      );
    }
    if (messagesError != null && messagesError !== "") {
      return (
        <div className="flex flex-1 items-center justify-center px-6">
          <div className="max-w-md rounded-3xl border border-destructive/20 bg-destructive/5 p-6 text-center">
            <h2 className="text-lg font-semibold">Unable to load messages</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {messagesError}
            </p>
          </div>
        </div>
      );
    }
    if (isMessagesLoading && selectedMessages.length === 0) {
      return (
        <div className="flex flex-1 items-center justify-center px-6">
          <div className="rounded-3xl border border-border/70 bg-background/80 px-6 py-5 text-center shadow-sm backdrop-blur">
            <p className="text-sm font-medium text-foreground">
              Loading {conversationTitle(conversation)}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Pulling the latest messages.
            </p>
          </div>
        </div>
      );
    }
    if (
      selectedMessages.some(isShownMessage) ||
      messageWindow?.before != null ||
      messageWindow?.after != null ||
      // Shown at the start of a thread, even one without replies
      (conversation.kind === "thread" &&
        conversation.thread.starter_preview !== null)
    ) {
      if (shownMessagesKey !== selectedChannelKey) {
        return <div className="flex-1" />;
      }
      return (
        <MessageList
          key={selectedChannelKey}
          conversation={conversation}
          messages={selectedMessages}
          messageWindow={messageWindow}
          onRetryOlderMessages={loadOlderMessages}
          onRetryNewerMessages={loadNewerMessages}
          isJumpToNewestShown={!isAtPresent || isFarFromNewest}
          isJumpingToNewest={isJumpingToPresent}
          onJumpToNewest={handleJumpToNewest}
          onOpenMessage={openMessage}
          onCancelLinkJump={handleCancelLinkJump}
          scrollContainerRef={scrollContainerRef}
          contentRef={messageContentRef}
          onScroll={handleMessagesScroll}
          activeAccount={activeAccount}
          canModerateMessages={canModerateMessages}
          editingMessage={editingMessage}
          onEditMessage={startEditing}
          onCancelEdit={focusComposer}
          onDeleteMessage={setMessagePendingDelete}
          onReply={canCompose ? replyToMessage : undefined}
          onStartThread={startThreadFrom}
          onOpenRoute={onOpenRoute}
          newMessagesAfter={newMessagesAfter}
        />
      );
    }
    return (
      <div className="flex flex-1 items-center justify-center px-6">
        <div className="max-w-md rounded-3xl border border-border/70 bg-background/80 p-6 text-center shadow-sm backdrop-blur">
          <h2 className="text-lg font-semibold">No messages yet</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            This{" "}
            {conversation.kind === "dm" ? "conversation" : conversation.kind} is
            quiet right now. Once someone posts, messages will appear here.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
          {conversation ? (
            <ConversationHeader
              key={selectedChannelKey}
              {...getHeaderContent(conversation)}
              hasMembersPane={hasMembersPane}
              isMembersPaneOpen={isMembersPaneOpen}
              onDeselectChannel={onDeselectChannel}
              onOpenMembers={onOpenMembers}
              onToggleMembersPane={handleToggleMembersPane}
            />
          ) : (
            <div className="flex min-h-9 items-center justify-between gap-3">
              <h1 className="text-xl font-semibold text-foreground">
                {emptyState.header}
              </h1>
              {hasMembersPane && !isMembersPaneOpen ? (
                <MembersPaneToggle
                  isOpen={false}
                  onToggle={handleToggleMembersPane}
                />
              ) : null}
            </div>
          )}
        </header>

        <div
          className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background"
          onContextMenu={(event) => {
            // Not in dialogs opened from messages, such as of an image
            if (isInsideTarget(event)) event.preventDefault();
          }}
          onDrop={(event) => {
            const dropped = droppedFiles(event);
            if (
              dropped.length === 0 ||
              !canCompose ||
              selectedChannelKey === null
            ) {
              return;
            }
            // With touch input, the composer shows an open edit
            if (isTouchInput && editingMessage) {
              attachFilesToEdit(selectedChannelKey, dropped);
            } else {
              attachFiles(selectedChannelKey, dropped);
            }
            focusComposer();
          }}
        >
          {renderConversation()}

          {canCompose && textChannelRef !== null ? (
            <div className="relative border-t border-border/70 bg-background px-4 py-2 sm:px-6">
              {sendError != null && sendError !== "" ? (
                <div className="pointer-events-none absolute right-4 bottom-full mb-2 z-10 sm:right-6">
                  <div className="pointer-events-auto max-w-sm rounded-2xl border border-destructive/25 bg-background/95 px-4 py-3 shadow-lg backdrop-blur">
                    <p className="text-sm font-semibold text-destructive">
                      Unable to send message
                    </p>
                    <p className="mt-1 text-sm break-words text-muted-foreground">
                      {sendError}
                    </p>
                  </div>
                </div>
              ) : null}
              <TypingIndicator
                textChannelRef={textChannelRef}
                activeAccount={activeAccount}
              />
              <button
                type="button"
                className="group mb-1 flex h-2 w-full cursor-row-resize touch-none items-start justify-center pointer-coarse:hidden"
                onPointerDown={handleComposerResizeStart}
                aria-label="Resize message input"
              >
                <span className="h-1.5 w-10 rounded-full bg-border/80 transition-colors group-hover:bg-muted-foreground/50" />
              </button>
              {targetMessage && !(isTouchInput && editingMessage) ? (
                <ComposerNotice
                  cancelLabel={
                    isStartingThread ? "Cancel thread" : "Cancel reply"
                  }
                  onCancel={() => {
                    setComposerTarget(null);
                  }}
                >
                  {isStartingThread ? (
                    <>
                      <MessageSquareText className="size-3.5 shrink-0" />
                      <span className="shrink-0">Starting a thread from</span>
                    </>
                  ) : (
                    <span className="max-w-3/4 shrink-0 truncate">
                      Replying to{" "}
                      <span
                        className={
                          targetMessage.author
                            ? "font-medium text-foreground"
                            : "font-medium italic"
                        }
                      >
                        {targetAuthorName}
                      </span>
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">
                    {targetMessage.deleted_at === null
                      ? formatMessagePreview(targetMessage.body)
                      : deletedTargetHint}
                  </span>
                </ComposerNotice>
              ) : null}
              <MessageComposerForm
                placeholder={
                  isStartingThread
                    ? "Message the new thread"
                    : composerPlaceholder(conversation)
                }
                textChannelRef={textChannelRef}
                textareaRef={textareaRef}
                height={composerHeight}
                isSending={isSending}
                isReplyDeleted={isReplyDeleted}
                onKeyDown={(event) => {
                  void handleKeyDown(event);
                }}
                onSubmit={handleFormSubmit}
                onDeleteMessage={setMessagePendingDelete}
              />
            </div>
          ) : null}
        </div>
      </section>

      {isMembersPaneShown ? (
        <>
          <button
            type="button"
            className="group relative flex w-3 shrink-0 cursor-col-resize items-stretch justify-center bg-sidebar/40 transition hover:bg-sidebar-accent/60"
            aria-label="Resize members pane"
            onPointerDown={handleMembersPaneResizeStart}
          >
            <Separator
              orientation="vertical"
              className="bg-sidebar-border transition group-hover:bg-primary"
            />
          </button>
          <aside
            aria-labelledby="members-pane-title"
            className="flex shrink-0 flex-col bg-background"
            style={{ width: `${membersPaneWidth}px` }}
          >
            <div className="flex items-center justify-between gap-2 border-b border-border/70 py-4 pr-6 pl-4">
              <p
                id="members-pane-title"
                className="text-sm font-semibold text-foreground"
              >
                Members
              </p>
              <MembersPaneToggle isOpen onToggle={handleToggleMembersPane} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-4">
              {membersPane}
            </div>
          </aside>
        </>
      ) : null}

      <DeleteMessageDialog
        key={selectedChannelKey}
        composerRef={textareaRef}
        message={messagePendingDelete}
        onOpenChange={(open) => {
          if (open) return;
          // A deletion may finish after another channel's dialog has opened
          setMessagePendingDelete((pending) =>
            pending === messagePendingDelete ? null : pending
          );
        }}
        onDeleteMessage={(message) =>
          deleteMessage(message).pipe(
            Effect.andThen(
              Effect.sync(() => {
                closeMessageEdit(message);
                textareaRef.current?.focus({ preventScroll: true });
              })
            )
          )
        }
      />
      <DeleteThreadsDialog
        threads={threadPendingDelete === null ? null : [threadPendingDelete]}
        isPost
        onOpenChange={(open) => {
          if (!open) setThreadPendingDelete(null);
        }}
      />
      <DeleteChannelDialog
        channel={channelPendingDelete}
        onOpenChange={(open) => {
          if (!open) setChannelPendingDelete(null);
        }}
        onDeleteChannel={onDeleteChannel}
      />
    </div>
  );
}
