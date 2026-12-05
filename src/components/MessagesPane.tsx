import * as Arr from "effect/Array";
import { restoreTextareaSelection } from "@/lib/textarea-selection";
import { formatMessagePreview } from "@/lib/message-preview";
import { resourceKey } from "@runelink/sdk";
import type {
  ActiveMessage,
  Message,
  MessageId,
  ResourceKey,
  ServerChannel,
  TextChannelId,
  UserRef,
} from "@runelink/sdk";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SubmitEvent, KeyboardEvent, ReactNode, RefObject } from "react";
import {
  ArrowLeft,
  Hash,
  LoaderCircle,
  PanelRight,
  ServerCrash,
  Users,
  X,
} from "lucide-react";
import { DELETED_USER_NAME } from "@/components/members/member-display";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Separator } from "@/components/ui/separator";
import { ChannelActionsMenu } from "@/components/sidebar/ChannelActionsMenu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { sameUserRef } from "@/lib/account-storage";
import { DmActionsMenu } from "@/components/dms/DmActionsMenu";
import { DmAvatar } from "@/components/dms/DmAvatar";
import {
  conversationTextChannelRef,
  conversationTitle,
} from "@/lib/conversation";
import type { Conversation } from "@/lib/conversation";
import { useAtomValue } from "@effect/atom-react";
import {
  EMPTY_COMPOSER,
  getComposer,
  messageComposerAtom,
  updateComposer as updateChannel,
} from "@/lib/message-composer-store";
import type { ChannelComposerState } from "@/lib/message-composer-store";
import {
  messageScrollAtom,
  setScrollPosition,
} from "@/lib/message-scroll-store";
import type { ScrollAnchor, ScrollPosition } from "@/lib/message-scroll-store";
import type { OlderMessages } from "@/lib/messages-store";
import { useElasticOverscroll } from "@/lib/use-elastic-overscroll";
import { getState } from "@/lib/atom-registry";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { DeleteMessageDialog } from "./messages/DeleteMessageDialog";
import { MessageComposerForm } from "./messages/MessageComposerForm";
import { MessageListItem } from "./messages/MessageListItem";
import { TypingIndicator } from "./messages/TypingIndicator";
import { noteMessageSent } from "@/lib/typing-store";
import type { RequestEffect } from "@/lib/runelink-session";
import * as Effect from "effect/Effect";
import { reportRunelinkFailure } from "@/lib/runelink-debug";
import { requestFailureMessage } from "@/lib/request-failure";
import { runPromise } from "@/lib/runtime";
import { DeleteChannelDialog } from "@/components/sidebar/DeleteChannelDialog";

type MessagesPaneProps = {
  conversation: Conversation | null;
  selectedMessages: readonly Message[];
  targetMessageId: MessageId | null;
  hasLoadedMessages: boolean;
  isSidebarLoading: boolean;
  sidebarError: string | null;
  emptyState: { header: string; title: string; description?: string };
  isMessagesLoading: boolean;
  messagesError: string | null;
  olderMessages: OlderMessages | undefined;
  onLoadOlderMessages: () => void;
  // Opens a message that isn't shown, such as a reply's older original
  onOpenMessage: (messageId: MessageId) => void;
  activeAccount: UserRef | null;
  canModerateMessages: boolean;
  canModerateMembers: boolean;
  canDeleteChannel: boolean;
  // Goes back to the sidebar on narrow layouts
  onDeselectChannel: () => void;
  onSendMessage: (
    body: string,
    replyTo: MessageId | null
  ) => RequestEffect<void>;
  onDeleteChannel: (channel: ServerChannel) => RequestEffect<void>;
  onEditChannel: (channel: ServerChannel) => void;
  onDeleteMessage: (message: Message) => RequestEffect<void>;
  // Shown beside the messages when passed, which App does on wide screens
  membersPane: ReactNode;
  // Opens the full-screen members page when there is no members pane. It is
  // absent for a conversation without members.
  onOpenMembers?: () => void;
};

const HEADER_ICON = "size-5 shrink-0 text-muted-foreground";
// Older messages load once the reader is this many screens from the oldest
// loaded, so that they're ready before reading reaches them.
const LOAD_OLDER_SCREENS = 3;
// A linked message that this many more pages of history don't reach is given
// up on, so that a link to a message that doesn't exist doesn't load the whole
// channel
const LINK_SEARCH_PAGES = 20;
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
  return window.localStorage.getItem(MEMBERS_PANE_OPEN_KEY) !== "false";
}

function clampMembersPaneWidth(value: number): number {
  return Math.min(
    MAX_MEMBERS_PANE_WIDTH,
    Math.max(MIN_MEMBERS_PANE_WIDTH, value)
  );
}

function loadStoredMembersPaneWidth(): number {
  const storedWidth = window.localStorage.getItem(MEMBERS_PANE_WIDTH_KEY);
  if (storedWidth == null || storedWidth === "") {
    return DEFAULT_MEMBERS_PANE_WIDTH;
  }

  const parsedWidth = Number(storedWidth);
  return Number.isFinite(parsedWidth)
    ? clampMembersPaneWidth(parsedWidth)
    : DEFAULT_MEMBERS_PANE_WIDTH;
}

function formatMessageTimestamp(timestamp: string): string {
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

  const timeLabel = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(value);

  if (dayDifference === 0) {
    return timeLabel;
  }

  if (dayDifference === 1) {
    return `Yesterday at ${timeLabel}`;
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "numeric",
    day: "numeric",
    year: "2-digit",
    hour: "numeric",
    minute: "2-digit",
  }).format(value);
}

function formatCompactTimestamp(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

const COMPACT_MESSAGE_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_COMPOSER_HEIGHT = 48;
const MIN_COMPOSER_HEIGHT = 48;
const MAX_COMPOSER_HEIGHT = 220;

function clampComposerHeight(value: number): number {
  return Math.min(MAX_COMPOSER_HEIGHT, Math.max(MIN_COMPOSER_HEIGHT, value));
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

  return (
    Date.parse(current.created_at) - Date.parse(previous.created_at) <=
    COMPACT_MESSAGE_WINDOW_MS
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

// Where a message is within the messages, which their elastic overscroll
// doesn't change
function positionInMessages(message: HTMLElement, content: HTMLElement) {
  return (
    message.getBoundingClientRect().top - content.getBoundingClientRect().top
  );
}

// Whether the message is shown to jump to
function jumpToMessage(id: MessageId, hasOlderMessages: boolean): boolean {
  const element = document.querySelector<HTMLElement>(
    `#${CSS.escape(`message-${id}`)}`
  );
  if (!element) return false;
  const scroller = element.closest<HTMLElement>("[data-message-scroll]");
  // Older messages load near the oldest loaded, and keeping the reader's place
  // as they do would cut a smooth scroll short.
  const isNearOldest =
    hasOlderMessages &&
    scroller !== null &&
    scroller.scrollTop +
      element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      (scroller.clientHeight - element.offsetHeight) / 2 <
      scroller.clientHeight * LOAD_OLDER_SCREENS;
  element.scrollIntoView({
    block: "center",
    behavior: isNearOldest ? "instant" : "smooth",
  });
  element.focus({ preventScroll: true });
  highlightMessage(element);
  return true;
}

// Above the oldest loaded message while there are more
function OlderMessagesStatus({
  olderMessages,
  onRetry,
}: {
  olderMessages: OlderMessages | undefined;
  onRetry: () => void;
}) {
  if (olderMessages?.before == null) return null;
  if (olderMessages.error !== null) {
    return (
      <div className="flex items-center justify-center gap-2 pb-3 text-sm text-muted-foreground">
        {olderMessages.error}
        <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </div>
    );
  }
  return (
    <div
      role="status"
      aria-label="Loading older messages"
      className="flex justify-center pb-3"
    >
      <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
    </div>
  );
}

function MessageList({
  conversation,
  messages,
  olderMessages,
  onRetryOlderMessages,
  onOpenMessage,
  scrollContainerRef,
  contentRef,
  composerRef,
  onScroll,
  onResize,
  activeAccount,
  canModerateMessages,
  canModerateMembers,
  editingMessage,
  onEditMessage,
  onCancelEdit,
  onDeleteMessage,
  onReply,
}: {
  conversation: Conversation;
  messages: readonly Message[];
  olderMessages: OlderMessages | undefined;
  onRetryOlderMessages: () => void;
  onOpenMessage: (messageId: MessageId) => void;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  onScroll: () => void;
  onResize: () => void;
  activeAccount: UserRef | null;
  canModerateMessages: boolean;
  canModerateMembers: boolean;
  editingMessage: ActiveMessage | null;
  onEditMessage: (message: ActiveMessage | null) => void;
  onCancelEdit: () => void;
  onDeleteMessage: (message: Message) => RequestEffect<void>;
  onReply: (message: ActiveMessage) => void;
}) {
  const [messagePendingDelete, setMessagePendingDelete] =
    useState<Message | null>(null);

  const isOneToOne =
    conversation.kind === "dm" && conversation.dmChannel.kind === "one_to_one";
  const activeMessages = messages.filter(
    (message): message is ActiveMessage => message.deleted_at === null
  );
  const messagesById = new Map(
    messages.map((message) => [message.id, message])
  );

  useEffect(() => {
    const element = scrollContainerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(onResize);
    observer.observe(element);
    // The messages change height too, such as when pages load or text rewraps
    if (contentRef.current) observer.observe(contentRef.current);
    return () => {
      observer.disconnect();
    };
  }, [scrollContainerRef, contentRef, onResize]);
  useElasticOverscroll(scrollContainerRef, contentRef);

  return (
    <>
      <div
        ref={scrollContainerRef}
        data-message-scroll
        onScroll={onScroll}
        // The pane keeps the reader's place as older messages load above it.
        className="flex flex-1 flex-col overflow-y-auto overscroll-y-none px-4 pt-5 pb-6 [overflow-anchor:none] sm:px-6"
      >
        <div ref={contentRef} className="flex flex-col gap-1">
          <OlderMessagesStatus
            olderMessages={olderMessages}
            onRetry={onRetryOlderMessages}
          />
          {activeMessages.map((message, index) => {
            const authorName = message.author?.name ?? DELETED_USER_NAME;
            const isCompact = shouldCompactMessage(
              message,
              activeMessages[index - 1],
              isOneToOne
            );
            const leadingMessageOffset = !isCompact && index > 0;
            const canDeleteMessage =
              canModerateMessages ||
              (Boolean(activeAccount) &&
                Boolean(message.author) &&
                sameUserRef(activeAccount, message.author));

            return (
              <MessageListItem
                key={message.id}
                conversation={conversation}
                message={message}
                authorName={authorName}
                isCompact={isCompact}
                leadingMessageOffset={leadingMessageOffset}
                compactTimestamp={formatCompactTimestamp(message.created_at)}
                fullTimestamp={formatMessageTimestamp(message.created_at)}
                replyTarget={
                  message.reply_to != null && message.reply_to !== ""
                    ? messagesById.get(message.reply_to)
                    : undefined
                }
                onReply={onReply}
                onJumpToMessage={(id) => {
                  if (jumpToMessage(id, olderMessages?.before != null)) {
                    // Keeps an instant jump if a page lands before it scrolls
                    onScroll();
                  } else {
                    onOpenMessage(id);
                  }
                }}
                canDeleteMessage={canDeleteMessage}
                canModerateMembers={canModerateMembers}
                editing={
                  editingMessage?.id === message.id ? editingMessage : null
                }
                onEdit={onEditMessage}
                onCancelEdit={onCancelEdit}
                onDeleteMessage={(nextMessage) => {
                  setMessagePendingDelete(nextMessage);
                }}
              />
            );
          })}
        </div>
      </div>
      <DeleteMessageDialog
        composerRef={composerRef}
        message={messagePendingDelete}
        onOpenChange={(open) => {
          if (!open) {
            setMessagePendingDelete(null);
          }
        }}
        onDeleteMessage={onDeleteMessage}
      />
    </>
  );
}

// Keyed by its conversation, so an open menu never carries over to another
// conversation
function ConversationHeader({
  icon,
  title,
  onTitleClick,
  renderMenu,
  hasMembersPane,
  isMembersPaneOpen,
  onDeselectChannel,
  onOpenMembers,
  onToggleMembersPane,
}: {
  icon: ReactNode;
  title: string;
  onTitleClick?: () => void;
  renderMenu: (menu: ReturnType<typeof useContextActionsMenu>) => ReactNode;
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
        {icon}
        <h1
          {...channelMenu.targetProps}
          className="truncate text-xl font-semibold text-foreground"
        >
          {onTitleClick ? (
            <button
              type="button"
              className="block w-full cursor-pointer truncate rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              onClick={onTitleClick}
            >
              {title}
            </button>
          ) : (
            title
          )}
        </h1>
      </div>

      <div className="flex shrink-0 items-center gap-1">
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
        <div className="sm:hidden">{renderMenu(channelMenu)}</div>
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
  selectedMessages,
  targetMessageId,
  hasLoadedMessages,
  isSidebarLoading,
  sidebarError,
  emptyState,
  isMessagesLoading,
  messagesError,
  olderMessages,
  onLoadOlderMessages,
  onOpenMessage,
  activeAccount,
  canModerateMessages,
  canModerateMembers,
  canDeleteChannel,
  onDeselectChannel,
  onSendMessage,
  onDeleteChannel,
  onEditChannel,
  onDeleteMessage,
  membersPane,
  onOpenMembers,
}: MessagesPaneProps) {
  const textChannelRef = useMemo(
    () => (conversation ? conversationTextChannelRef(conversation) : null),
    [conversation]
  );
  const selectedChannelKey = textChannelRef
    ? resourceKey(textChannelRef)
    : null;
  const [channelPendingDelete, setChannelPendingDelete] =
    useState<ServerChannel | null>(null);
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
  const focusedInput = useComposerValue(
    selectedChannelKey,
    (state) => state.focusedInput
  );
  const replyToId = useComposerValue(
    selectedChannelKey,
    (state) => state.replyTo
  );
  const isSending = useComposerValue(
    selectedChannelKey,
    (state) => state.sending !== null
  );
  const sendError = useComposerValue(
    selectedChannelKey,
    (state) => state.sendError
  );
  const replyTarget =
    replyToId != null && replyToId !== ""
      ? selectedMessages.find((message) => message.id === replyToId)
      : undefined;

  function setEditing(message: ActiveMessage | null) {
    if (selectedChannelKey !== null) {
      updateChannel(selectedChannelKey, (state) => ({
        ...state,
        focusedInput: message ? "edit" : "draft",
        editing: message
          ? {
              session: {},
              message,
              body: message.body,
              selection: null,
              isSaving: false,
              error: null,
            }
          : null,
      }));
    }
  }

  function setReplyTo(replyTo: MessageId | null) {
    if (selectedChannelKey !== null) {
      updateChannel(selectedChannelKey, (state) => ({ ...state, replyTo }));
    }
  }

  function setSendError(message: string | null) {
    if (selectedChannelKey !== null) {
      updateChannel(selectedChannelKey, (state) => ({
        ...state,
        sendError: message,
      }));
    }
  }

  const [composerHeight, setComposerHeight] = useState(DEFAULT_COMPOSER_HEIGHT);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollToBottomOnEditRef = useRef(false);
  const hasRestoredScrollRef = useRef(false);
  const previousTargetMessageIdRef = useRef(targetMessageId);
  const previousChannelKeyRef = useRef<ResourceKey<TextChannelId> | null>(null);
  const previousMessageCountRef = useRef(0);
  const wasAtBottomRef = useRef(true);
  const messageContentRef = useRef<HTMLDivElement | null>(null);
  // The messages in view and where they were scrolled to. The first of them
  // still shown stays in place as messages load above it.
  const scrollPositionRef = useRef<ScrollPosition>({
    scrollTop: 0,
    anchors: [],
  });

  const canCompose =
    conversation !== null && (sidebarError == null || sidebarError === "");
  const hasTarget = targetMessageId != null && targetMessageId !== "";
  const linkedMessage = hasTarget
    ? selectedMessages.find((message) => message.id === targetMessageId)
    : undefined;
  const isLinkedMessageMissing = hasTarget && linkedMessage === undefined;
  const hasOlderMessages = olderMessages?.before != null;
  // The pages loaded before each link, which its search doesn't count
  const linkSearchKey = hasTarget
    ? `${selectedChannelKey}/${targetMessageId}`
    : null;
  const [linkSearchStart, setLinkSearchStart] = useState({
    key: linkSearchKey,
    pageCount: olderMessages?.pageCount ?? 1,
  });
  if (linkSearchStart.key !== linkSearchKey) {
    setLinkSearchStart({
      key: linkSearchKey,
      pageCount: olderMessages?.pageCount ?? 1,
    });
  }
  // Older messages load until they reach it
  const isFindingLinkedMessage =
    isLinkedMessageMissing &&
    hasOlderMessages &&
    olderMessages.error === null &&
    olderMessages.pageCount - linkSearchStart.pageCount < LINK_SEARCH_PAGES;
  function getMessageLinkError() {
    if (linkedMessage) {
      if (linkedMessage.deleted_at !== null) {
        return "The linked message has been deleted.";
      }
      return null;
    }
    if (olderMessages?.error != null) {
      return "Older messages couldn't load to find the linked message.";
    }
    return hasOlderMessages
      ? "The linked message could not be found in recent messages."
      : "The linked message could not be found.";
  }

  const messageLinkError = getMessageLinkError();

  useEffect(() => {
    if (
      targetMessageId == null ||
      targetMessageId === "" ||
      selectedChannelKey === null ||
      !canCompose ||
      isSidebarLoading ||
      !hasLoadedMessages ||
      isMessagesLoading ||
      (messagesError != null && messagesError !== "") ||
      isFindingLinkedMessage ||
      !messageLinkError
    ) {
      return;
    }

    toast.error(messageLinkError, {
      id: `message-link-${selectedChannelKey}-${targetMessageId}`,
    });
  }, [
    canCompose,
    hasLoadedMessages,
    isFindingLinkedMessage,
    isMessagesLoading,
    isSidebarLoading,
    messageLinkError,
    messagesError,
    selectedChannelKey,
    targetMessageId,
  ]);

  const isReplyDeleted =
    replyTarget !== undefined && replyTarget.deleted_at !== null;

  const isAtBottom = useCallback((element: HTMLDivElement): boolean => {
    const threshold = 32;
    return (
      element.scrollHeight - element.clientHeight - element.scrollTop <=
      threshold
    );
  }, []);

  const scrollToBottom = useCallback(() => {
    const element = scrollContainerRef.current;
    if (!element) return;

    element.scrollTop = element.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    if (editingMessage && scrollToBottomOnEditRef.current) {
      scrollToBottomOnEditRef.current = false;
      scrollToBottom();
    }
  }, [editingMessage, scrollToBottom]);

  const recordScrollAnchors = useCallback(() => {
    const element = scrollContainerRef.current;
    const content = messageContentRef.current;
    if (!element || !content) return;
    const messages = content.querySelectorAll<HTMLElement>("[id^='message-']");
    const view = element.getBoundingClientRect();
    // The messages are in order, so the first in view is found by halves.
    let first = 0;
    let end = messages.length;
    while (first < end) {
      const middle = Math.floor((first + end) / 2);
      if (messages[middle].getBoundingClientRect().bottom > view.top) {
        end = middle;
      } else {
        first = middle + 1;
      }
    }
    const anchors: ScrollAnchor[] = [];
    for (let index = first; index < messages.length; index += 1) {
      const message = messages[index];
      if (message.getBoundingClientRect().top >= view.bottom) break;
      anchors.push({
        id: message.id,
        top: positionInMessages(message, content),
      });
    }
    scrollPositionRef.current = { scrollTop: element.scrollTop, anchors };
  }, []);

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

  useLayoutEffect(() => {
    const input = textareaRef.current;
    if (!input || selectedChannelKey === null) return;
    restoreTextareaSelection(input, getComposer(selectedChannelKey).selection);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Restore selection when the composer becomes available.
  }, [canCompose, selectedChannelKey]);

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
    window.localStorage.setItem(
      MEMBERS_PANE_WIDTH_KEY,
      String(membersPaneWidth)
    );
  }, [membersPaneWidth]);

  // Scrolls by however far the first anchor still shown has moved, from where
  // the anchors were recorded, since the browser may have already moved the
  // scroll position to fit shorter messages
  const restoreScrollAnchor = useCallback(() => {
    const element = scrollContainerRef.current;
    const content = messageContentRef.current;
    if (!element || !content) return;
    const { scrollTop, anchors } = scrollPositionRef.current;
    for (const anchor of anchors) {
      const message = content.querySelector<HTMLElement>(
        `#${CSS.escape(anchor.id)}`
      );
      if (!message) continue;
      const shift = positionInMessages(message, content) - anchor.top;
      if (Math.abs(shift) >= 1) {
        element.scrollTop = scrollTop + shift;
      }
      return;
    }
  }, []);

  // Stay at the bottom when the message list resizes, such as for the
  // on-screen keyboard, if the reader was there
  const handleMessagesResize = useCallback(() => {
    if (wasAtBottomRef.current) {
      scrollToBottom();
      return;
    }
    // Messages above may have changed height, such as by wrapping
    restoreScrollAnchor();
    recordScrollAnchors();
    if (hasRestoredScrollRef.current && selectedChannelKey !== null) {
      setScrollPosition(selectedChannelKey, scrollPositionRef.current);
    }
  }, [
    recordScrollAnchors,
    restoreScrollAnchor,
    scrollToBottom,
    selectedChannelKey,
  ]);

  useLayoutEffect(() => {
    if (previousChannelKeyRef.current === selectedChannelKey) {
      return;
    }

    previousChannelKeyRef.current = selectedChannelKey;
    hasRestoredScrollRef.current = false;
    previousMessageCountRef.current = selectedMessages.length;
    wasAtBottomRef.current = true;
  }, [selectedChannelKey, selectedMessages.length]);

  useLayoutEffect(() => {
    if (previousTargetMessageIdRef.current === targetMessageId) return;
    previousTargetMessageIdRef.current = targetMessageId;
    hasRestoredScrollRef.current = false;
  }, [targetMessageId]);

  // A search for the linked message that resumes, such as by retrying a failed
  // page, scrolls to it once it is found.
  useLayoutEffect(() => {
    if (isFindingLinkedMessage) hasRestoredScrollRef.current = false;
  }, [isFindingLinkedMessage]);

  // After the resets above, and before the effects below, which may scroll on
  // purpose. A reader at the bottom stays there instead. It holds the view
  // while a linked message loads too, until the jump to it.
  useLayoutEffect(() => {
    if (!wasAtBottomRef.current) restoreScrollAnchor();
  });

  // Runs after every render because the scroll container can mount without any
  // of the values read here changing (e.g. once the sidebar finishes loading).
  useLayoutEffect(() => {
    if (
      selectedChannelKey === null ||
      isMessagesLoading ||
      (hasTarget && (!hasLoadedMessages || isFindingLinkedMessage)) ||
      hasRestoredScrollRef.current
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
    } else if (savedPosition === undefined) {
      scrollToBottom();
    } else {
      // Messages may have loaded above since
      element.scrollTop = savedPosition.scrollTop;
      scrollPositionRef.current = savedPosition;
      restoreScrollAnchor();
    }

    wasAtBottomRef.current = isAtBottom(element);
    hasRestoredScrollRef.current = true;
    previousMessageCountRef.current = selectedMessages.length;
  });

  useLayoutEffect(() => {
    if (selectedChannelKey === null || !hasRestoredScrollRef.current) {
      previousMessageCountRef.current = selectedMessages.length;
      return;
    }

    const element = scrollContainerRef.current;
    if (!element) {
      previousMessageCountRef.current = selectedMessages.length;
      return;
    }

    const previousMessageCount = previousMessageCountRef.current;
    const nextMessageCount = selectedMessages.length;

    if (nextMessageCount > previousMessageCount && wasAtBottomRef.current) {
      scrollToBottom();
    }

    wasAtBottomRef.current = isAtBottom(element);
    previousMessageCountRef.current = nextMessageCount;
  }, [isAtBottom, scrollToBottom, selectedChannelKey, selectedMessages]);

  // Loads that are already running are shared.
  function loadOlderMessagesIfNeeded() {
    if (!hasOlderMessages || olderMessages.error !== null) return;
    const element = scrollContainerRef.current;
    const isNearOldest =
      element !== null &&
      hasRestoredScrollRef.current &&
      element.scrollTop < element.clientHeight * LOAD_OLDER_SCREENS;
    if (isFindingLinkedMessage || isNearOldest) onLoadOlderMessages();
  }

  function handleMessagesScroll() {
    if (selectedChannelKey === null) return;

    const element = scrollContainerRef.current;
    if (!element) return;

    wasAtBottomRef.current = isAtBottom(element);
    recordScrollAnchors();
    // Scrolling before the reader's place is restored, such as to stay at the
    // bottom while a linked message loads, would replace it.
    if (hasRestoredScrollRef.current) {
      setScrollPosition(selectedChannelKey, scrollPositionRef.current);
    }
    loadOlderMessagesIfNeeded();
  }

  // After the effects above, which may have scrolled. Every commit and scroll
  // saves the reader's place, so it's saved when they leave.
  useLayoutEffect(() => {
    if (!scrollContainerRef.current) {
      // Such as while the servers load again, after which it's restored
      hasRestoredScrollRef.current = false;
      return;
    }
    recordScrollAnchors();
    if (hasRestoredScrollRef.current && selectedChannelKey !== null) {
      setScrollPosition(selectedChannelKey, scrollPositionRef.current);
    }
  });

  // Older messages may be needed without scrolling, such as when the loaded
  // ones don't reach far enough above the view.
  useEffect(() => {
    loadOlderMessagesIfNeeded();
  });

  async function handleSubmit() {
    if (!canCompose || selectedChannelKey === null || isSending) return;
    const nextBody = getComposer(selectedChannelKey).draft.trim();
    if (!nextBody) return;

    if (replyTarget && replyTarget.deleted_at !== null) {
      setSendError(
        "The original message was deleted. Cancel the reply or choose another message."
      );
      return;
    }
    const sending = {};
    updateChannel(selectedChannelKey, (state) => ({
      ...state,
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
      onSendMessage(nextBody, replyTarget?.id ?? null).pipe(
        Effect.match({
          onSuccess: () => {
            if (textChannelRef !== null) {
              noteMessageSent(textChannelRef);
            }
            updateChannel(selectedChannelKey, (state) =>
              state.sending === sending
                ? {
                    ...state,
                    draft: "",
                    selection: null,
                    replyTo: null,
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
      !editingMessage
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
        setEditing(latest);
      }
      return;
    }
    if (event.key === "Escape") {
      setReplyTo(null);
      return;
    }
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return;
    }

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
      return {
        // Spaced further than an icon, since its badge sticks out
        icon: (
          <div className="mr-1 shrink-0">
            <DmAvatar
              kind={dmChannel.kind}
              users={avatarUsers}
              cutoutClassName="bg-background"
            />
          </div>
        ),
        title: name,
        renderMenu: (menu: ReturnType<typeof useContextActionsMenu>) => (
          <DmActionsMenu
            contextMenu={menu}
            dmChannel={dmChannel}
            name={name}
            forceVisible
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
      selectedMessages.some((message) => message.deleted_at === null) ||
      hasOlderMessages
    ) {
      return (
        <MessageList
          key={selectedChannelKey}
          conversation={conversation}
          messages={selectedMessages}
          olderMessages={olderMessages}
          onRetryOlderMessages={onLoadOlderMessages}
          onOpenMessage={onOpenMessage}
          scrollContainerRef={scrollContainerRef}
          contentRef={messageContentRef}
          composerRef={textareaRef}
          onScroll={handleMessagesScroll}
          onResize={handleMessagesResize}
          activeAccount={activeAccount}
          canModerateMessages={canModerateMessages}
          canModerateMembers={canModerateMembers}
          editingMessage={editingMessage}
          onEditMessage={setEditing}
          onCancelEdit={() =>
            textareaRef.current?.focus({ preventScroll: true })
          }
          onDeleteMessage={(message) =>
            onDeleteMessage(message).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  if (editingMessage?.id === message.id) setEditing(null);
                  textareaRef.current?.focus({ preventScroll: true });
                })
              )
            )
          }
          onReply={(message) => {
            setReplyTo(message.id);
            textareaRef.current?.focus();
          }}
        />
      );
    }
    return (
      <div className="flex flex-1 items-center justify-center px-6">
        <div className="max-w-md rounded-3xl border border-border/70 bg-background/80 p-6 text-center shadow-sm backdrop-blur">
          <h2 className="text-lg font-semibold">No messages yet</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            This {conversation.kind === "dm" ? "conversation" : "channel"} is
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
            event.preventDefault();
          }}
        >
          {renderConversation()}

          {canCompose && textChannelRef !== null ? (
            <div className="relative border-t border-border/70 bg-background px-4 py-2 sm:px-6">
              <TypingIndicator
                textChannelRef={textChannelRef}
                activeAccount={activeAccount}
              />
              <button
                type="button"
                className="group mb-1 flex h-2 w-full cursor-row-resize touch-none items-start justify-center"
                onPointerDown={handleComposerResizeStart}
                aria-label="Resize message input"
              >
                <span className="h-1.5 w-10 rounded-full bg-border/80 transition-colors group-hover:bg-muted-foreground/50" />
              </button>
              {replyTarget ? (
                <div className="mb-2 flex min-w-0 items-center gap-2 rounded-xl bg-muted/55 px-4 py-2 text-xs text-muted-foreground">
                  <span className="shrink-0">
                    Replying to{" "}
                    {replyTarget.author ? (
                      <span className="font-medium text-foreground">
                        {replyTarget.author.name}
                      </span>
                    ) : (
                      <span className="font-medium italic">
                        {DELETED_USER_NAME}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {replyTarget.deleted_at === null
                      ? formatMessagePreview(replyTarget.body)
                      : "Original message was deleted. Cancel to send without replying."}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6 shrink-0"
                    aria-label="Cancel reply"
                    onClick={() => {
                      setReplyTo(null);
                    }}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              ) : null}
              <MessageComposerForm
                placeholder={`Message ${conversationTitle(conversation)}`}
                textChannelRef={textChannelRef}
                textareaRef={textareaRef}
                height={composerHeight}
                isSending={isSending}
                isReplyDeleted={isReplyDeleted}
                onKeyDown={(event) => {
                  void handleKeyDown(event);
                }}
                onSubmit={handleFormSubmit}
              />
            </div>
          ) : null}

          {sendError != null && sendError !== "" ? (
            <div className="pointer-events-none absolute bottom-24 right-4 z-10 sm:right-6">
              <div className="pointer-events-auto max-w-sm rounded-2xl border border-destructive/25 bg-background/95 px-4 py-3 shadow-lg backdrop-blur">
                <p className="text-sm font-semibold text-destructive">
                  Unable to send message
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {sendError}
                </p>
              </div>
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
