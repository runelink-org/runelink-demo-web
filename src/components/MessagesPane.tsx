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
  ServerCrash,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChannelActionsMenu } from "@/components/sidebar/ChannelActionsMenu";
import { sameUserRef } from "@/lib/account-storage";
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
  jumpToMessage as moveWindow,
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
import { imageSizesAtom, sendWithFiles } from "@/lib/assets-store";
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
import { reactionsAtom } from "@/lib/reactions-store";
import { DeleteChannelDialog } from "@/components/sidebar/DeleteChannelDialog";
import { MembersButton } from "@/components/members/MembersPane";
import { HeaderTitleButton } from "@/components/HeaderTitleButton";
import { NavigationLink } from "@/components/NavigationLink";
import { ThreadActionsMenu } from "@/components/threads/ThreadActionsMenu";
import { ThreadStarterCard } from "@/components/threads/ThreadStarterCard";
import { getAppRoutePath, getContentRoute } from "@/lib/app-route";
import { OpenLinkContext } from "@/lib/open-link-context";
import type { AppRoute } from "@/lib/app-route";
import { postStartersAtom } from "@/lib/post-starters-store";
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
// Before any message, to load a post's first replies
const EARLIEST_TIME = "1970-01-01T00:00:00Z";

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
  // Images taking their size on the way would stop a smooth scroll short
  element.scrollIntoView({ block: "center", behavior: "instant" });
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

// The first message that starts in the view or reaches its bottom, and how far
// its top is from the view's. One that's partly hidden above may have an image
// shrink as it loads, which mustn't move those below. A post's starter stands
// in only without one, since editing can resize the starter without saving its
// offset again.
function readScrollPosition(scroller: HTMLElement): MessageScrollPosition {
  const { top, bottom } = scroller.getBoundingClientRect();
  const rows = messageRows(scroller);
  const row =
    rows[
      firstRowPast(rows, (rect) => rect.top >= top || rect.bottom >= bottom)
    ] ??
    rows.at(-1) ??
    scroller.querySelector<HTMLElement>(
      "[data-post-starter] [data-message-id]"
    );
  if (row === null) return null;
  const messageId = idOfRow(row);
  if (messageId === null) return null;
  return { messageId, offset: row.getBoundingClientRect().top - top };
}

// How far the view is below the top of the list
function distanceFromStart(scroller: HTMLElement): number {
  return scroller.scrollHeight - scroller.clientHeight + scroller.scrollTop;
}

// Scrolls a message back to where it was, if it's shown, or to the start of
// the list
function restoreScrollPosition(
  scroller: HTMLElement,
  position: NonNullable<MessageScrollPosition>
): boolean {
  let distance: number;
  if (position === "start") {
    distance = -distanceFromStart(scroller);
  } else {
    if (!("messageId" in position)) return false;
    const row = scroller.querySelector(
      `[data-message-id="${CSS.escape(position.messageId)}"]`
    );
    if (!row) return false;
    distance =
      row.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      position.offset;
  }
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
  const isOwn = ({ author }: ActiveMessage) =>
    author !== null && sameUserRef(activeAccount, author);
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
    canDeleteMessage: canModerateMessages || isOwn(message),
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
              onEdit={isLoaded && isOwn(message) ? onEditMessage : undefined}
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
                    onEdit={isOwn(message) ? onEditMessage : undefined}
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
  onDeselectChannel,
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
  onDeselectChannel: () => void;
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
        <div className={cn(!isMenuAlwaysShown && "sm:hidden")}>
          {renderMenu(channelMenu)}
        </div>
        <MembersButton />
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
  // shows it at once
  const shownMessagesKey = useDeferredValue(selectedChannelKey);
  const [channelPendingDelete, setChannelPendingDelete] =
    useState<ServerChannel | null>(null);
  const [messagePendingDelete, setMessagePendingDelete] =
    useState<ActiveMessage | null>(null);
  const [threadPendingDelete, setThreadPendingDelete] =
    useState<ServerThread | null>(null);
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
  // While smoothly scrolling to the newest message
  const isScrollingToNewestRef = useRef(false);
  const hasRestoredScrollRef = useRef(false);
  const previousTargetMessageIdRef = useRef(targetMessageId);
  const previousChannelKeyRef = useRef<ResourceKey<TextChannelId> | null>(null);
  // Whether the channel decided where to open, once each time it opens
  const hasOpenedRef = useRef(false);
  // Whether the reader had a place in the channel before it opened, since the
  // view can save one before the read positions load
  const hadPlaceRef = useRef(false);
  // Whether a post opened at its start and has all fit in the view since
  const isKeptAtStartRef = useRef(false);
  const messageContentRef = useRef<HTMLDivElement | null>(null);
  // Changes with the reactions to the messages here, a post's starter included
  const reactionsVersion = useAtomValue(reactionsAtom, (state) => {
    const ids = selectedMessages.map((message) => message.id);
    if (conversation?.kind === "thread") {
      const { starter_message_id: starterId } = conversation.thread;
      if (starterId !== null) ids.push(starterId);
    }
    return textChannelHost === null
      ? ""
      : ids
          .map((id) => state[resourceKey({ host: textChannelHost, id })])
          .map((reactions) => reactions?.updated_at)
          .join(",");
  });
  const [isFarFromNewest, setIsFarFromNewest] = useState(false);

  const canCompose =
    conversation !== null && (sidebarError == null || sidebarError === "");
  // The window reaches the newest message
  const isAtPresent = messageWindow?.after == null;
  const openPost =
    conversation?.kind === "thread" && conversation.channel.kind === "forum"
      ? conversation.thread
      : null;
  const isPostStartShown = openPost !== null && messageWindow?.before == null;
  const activeMessages = useMemo(
    () =>
      selectedMessages.filter(
        (message): message is ActiveMessage => message.deleted_at === null
      ),
    [selectedMessages]
  );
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

  useLayoutEffect(() => {
    if (previousChannelKeyRef.current === selectedChannelKey) {
      return;
    }

    previousChannelKeyRef.current = selectedChannelKey;
    hasRestoredScrollRef.current = false;
    isScrollingToNewestRef.current = false;
    // Each time a channel opens, it decides where to open again
    hasOpenedRef.current = false;
    isKeptAtStartRef.current = false;
    hadPlaceRef.current =
      selectedChannelKey !== null &&
      getState(messageScrollAtom)[selectedChannelKey] !== undefined;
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
  // again. A post opens at its start, unless there are replies and the reader
  // has a place among them. This runs before the restore effect below, which
  // does the scrolling.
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
    const saved = getState(messageScrollAtom)[selectedChannelKey];
    if (summary === undefined || summary.unread_count === 0) {
      setNewMessages(null);
      // Only members have positions in a post, so to others its replies are as
      // new as its starter
      if (
        openPost === null ||
        hasTarget ||
        saved != null ||
        (activeMessages.length > 0 &&
          (summary !== undefined || hadPlaceRef.current))
      ) {
        return;
      }
      setScrollPosition(selectedChannelKey, "start");
      isKeptAtStartRef.current = true;
      hasRestoredScrollRef.current = false;
      if (messageWindow.before !== null) {
        void runPromise(
          moveWindow(textChannelRef, { around_time: EARLIEST_TIME })
        );
      }
      return;
    }
    // None if nothing has been read
    const readMessage = summary.read_message;
    setNewMessages({ textChannelKey: selectedChannelKey, after: readMessage });
    // Positions that load after the reader moved away from where the view
    // opened leave the view where they are
    if (
      hasTarget ||
      (!isFirstUnreadRequested && hasRestoredScrollRef.current && saved != null)
    ) {
      return;
    }
    const isFirstUnreadLoaded =
      firstNewMessage(
        activeMessages,
        readMessage,
        messageWindow.before === null
      ) !== undefined;
    setScrollPosition(selectedChannelKey, { after: readMessage });
    hasRestoredScrollRef.current = false;
    // By time, as the read message may have been deleted
    if (!isFirstUnreadLoaded) {
      void runPromise(
        moveWindow(textChannelRef, {
          around_time: readMessage?.created_at ?? EARLIEST_TIME,
        })
      );
    }
  }, [
    activeMessages,
    hasTarget,
    isFirstUnreadRequested,
    isMessagesLoading,
    isReadPositionsLoaded,
    messageWindow,
    openPost,
    selectedChannelKey,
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
    const newest = activeMessages.at(-1);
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
  }, [activeMessages, isAtBottom, isAtPresent, textChannelRef]);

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
      const isAtNewest = isAtBottom(element) && isAtPresent;
      const isAtStart = isPostStartShown && distanceFromStart(element) < 1;
      isKeptAtStartRef.current &&= isAtNewest && isAtStart;
      if (isAtNewest) {
        setScrollPosition(selectedChannelKey, null);
      } else {
        setScrollPosition(
          selectedChannelKey,
          isAtStart ? "start" : readScrollPosition(element)
        );
      }
    },
    [isAtBottom, isAtPresent, isPostStartShown, selectedChannelKey]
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
    let savedPosition = getState(messageScrollAtom)[selectedChannelKey];
    if (
      savedPosition != null &&
      savedPosition !== "start" &&
      "after" in savedPosition
    ) {
      const firstUnread = firstNewMessage(
        activeMessages,
        savedPosition.after,
        messageWindow?.before == null
      );
      savedPosition = firstUnread
        ? { messageId: firstUnread.id, offset: FIRST_UNREAD_OFFSET }
        : null;
    }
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
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Reactions add and remove rows below messages.
    reactionsVersion,
    // The list mounts after the rest of the pane
    shownMessagesKey,
    textChannelRef,
  ]);

  // Keeps the reader in place as images take their size and a post's starter
  // loads. Read here so that the pane commits together with them.
  const imageSizes = useAtomValue(imageSizesAtom);
  const postStarter = useAtomValue(postStartersAtom, (starters) =>
    openPost === null || openPost.starter_message_id === null
      ? undefined
      : starters[
          resourceKey({ host: openPost.host, id: openPost.starter_message_id })
        ]
  );
  useLayoutEffect(() => {
    const element = scrollContainerRef.current;
    if (
      selectedChannelKey === null ||
      element === null ||
      !(hasRestoredScrollRef.current || isFindingLinkedMessage) ||
      // Moving the view would stop it
      isScrollingToNewestRef.current
    ) {
      return;
    }
    // Without one, the view stays at the bottom by itself, but a post that no
    // longer fits stays at its start
    const position =
      getState(messageScrollAtom)[selectedChannelKey] ??
      (isKeptAtStartRef.current ? "start" : null);
    if (position !== null) restoreScrollPosition(element, position);
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Runs as images take their size and a post's starter loads.
    imageSizes,
    isFindingLinkedMessage,
    postStarter,
    selectedChannelKey,
  ]);

  // Loads that are already running are shared.
  function loadMessagesIfNeeded() {
    const element = scrollContainerRef.current;
    if (element === null || !isTrackingReader()) return;
    const screensAhead = element.clientHeight * LOAD_AHEAD_SCREENS;
    if (
      messageWindow?.before != null &&
      messageWindow.olderError === null &&
      distanceFromStart(element) < screensAhead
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
    // Here too, as older browsers don't say when scrolling ends
    if (isAtBottom(element)) isScrollingToNewestRef.current = false;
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
    isScrollingToNewestRef.current = false;
    // Before an image that takes its size could move the view back
    if (scrollContainerRef.current) {
      recordScrollPosition(scrollContainerRef.current);
    }
  }, [recordScrollPosition, textChannelRef]);

  function handleJumpToNewest() {
    if (isAtPresent) {
      handleCancelLinkJump();
      const element = scrollContainerRef.current;
      if (element === null) return;
      isScrollingToNewestRef.current = true;
      element.addEventListener(
        "scrollend",
        () => {
          isScrollingToNewestRef.current = false;
        },
        { once: true }
      );
      element.scrollTo({ top: 0, behavior: "smooth" });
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
            // Sent messages show at the newest, unless they started a thread or
            // the reader has moved to another channel since
            if (
              previousChannelKeyRef.current === selectedChannelKey &&
              !isStartingThread
            ) {
              const { jumpByTextChannelKey, windowByTextChannelKey } =
                getState(messagesAtom);
              setScrollPosition(selectedChannelKey, null);
              isKeptAtStartRef.current = false;
              if (
                windowByTextChannelKey[selectedChannelKey]?.after == null &&
                jumpByTextChannelKey[selectedChannelKey] === undefined
              ) {
                scrollToBottom();
              } else {
                jumpTo(textChannelRef, null);
              }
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
      const latest = activeMessages.at(-1);
      if (
        latest?.author &&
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
    <>
      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
          {conversation ? (
            <ConversationHeader
              key={selectedChannelKey}
              {...getHeaderContent(conversation)}
              onDeselectChannel={onDeselectChannel}
            />
          ) : (
            <div className="flex min-h-9 items-center justify-between gap-3">
              <h1 className="text-xl font-semibold text-foreground">
                {emptyState.header}
              </h1>
              <MembersButton />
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
    </>
  );
}
