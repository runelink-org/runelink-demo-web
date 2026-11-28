import { resourceKey } from "@runelink/sdk";
import * as Arr from "effect/Array";
import {
  readTextareaSelection,
  restoreTextareaSelection,
  sameTextareaSelection,
} from "@/lib/textarea-selection";
import { formatMessagePreview } from "@/lib/message-preview";
import type {
  ActiveMessage,
  Message,
  MessageId,
  ResourceKey,
  ServerChannel,
  ServerChannelId,
  ServerWithChannels,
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
  PanelRight,
  SendHorizonal,
  ServerCrash,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Separator } from "@/components/ui/separator";
import { ChannelActionsMenu } from "@/components/sidebar/ChannelActionsMenu";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { sameUserRef } from "@/lib/account-storage";
import type { AppRoute } from "@/lib/app-route";
import { useAtomValue } from "@effect/atom-react";
import {
  EMPTY_COMPOSER,
  getComposer,
  messageComposerAtom,
  updateComposer as updateChannel,
} from "@/lib/message-composer-store";
import { messageScrollAtom, setScrollTop } from "@/lib/message-scroll-store";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { DeleteMessageDialog } from "./messages/DeleteMessageDialog";
import { MessageListItem } from "./messages/MessageListItem";
import { TypingIndicator } from "./messages/TypingIndicator";
import { ownedTextChannelRefOf } from "@/lib/runelink-store-utils";
import { noteDraftChanged, noteMessageSent } from "@/lib/typing-store";
import type { RequestEffect } from "@/lib/runelink-session";
import * as Effect from "effect/Effect";
import { reportRunelinkFailure } from "@/lib/runelink-debug";
import { requestFailureMessage } from "@/lib/request-failure";
import { runPromise } from "@/lib/runtime";
import { DeleteChannelDialog } from "@/components/sidebar/DeleteChannelDialog";

type MessagesPaneProps = {
  selectedServer: ServerWithChannels | null;
  selectedChannel: ServerWithChannels["channels"][number] | undefined;
  selectedMessages: readonly Message[];
  targetMessageId: MessageId | null;
  hasLoadedMessages: boolean;
  isSidebarLoading: boolean;
  sidebarError: string | null;
  hydratedServerCount: number;
  isMessagesLoading: boolean;
  messagesError: string | null;
  activeAccount: UserRef | null;
  canModerateMessages: boolean;
  canModerateMembers: boolean;
  canDeleteChannel: boolean;
  onDeselectChannel: () => void;
  onSendMessage: (
    body: string,
    replyTo: MessageId | null
  ) => RequestEffect<void>;
  onDeleteChannel: (
    channel: ServerWithChannels["channels"][number]
  ) => RequestEffect<void>;
  onEditChannel: (channel: ServerChannel) => void;
  onDeleteMessage: (message: Message) => RequestEffect<void>;
  // Shown beside the messages when passed, which App does on wide screens
  membersPane: ReactNode;
  // Opens the full-screen members page when there is no members pane
  onOpenMembers: () => void;
};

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

function shouldCompactMessage(current: Message, previous?: Message): boolean {
  if (!previous || (current.reply_to != null && current.reply_to !== "")) {
    return false;
  }

  if (!current.author || !previous.author) {
    return false;
  }

  if (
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

function jumpToMessage(id: MessageId) {
  const element = document.querySelector<HTMLElement>(
    `#${CSS.escape(`message-${id}`)}`
  );
  if (!element) return;
  element.scrollIntoView({ block: "center", behavior: "smooth" });
  element.focus({ preventScroll: true });
  highlightMessage(element);
}

function MessageList({
  channelKey,
  channelRoute,
  messages,
  scrollContainerRef,
  composerRef,
  onScroll,
  activeAccount,
  canModerateMessages,
  canModerateMembers,
  editingMessage,
  onEditMessage,
  onCancelEdit,
  onDeleteMessage,
  onReply,
}: {
  channelKey: ResourceKey<ServerChannelId>;
  channelRoute: Extract<AppRoute, { screen: "channel" }>;
  messages: readonly Message[];
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  onScroll: () => void;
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

  const activeMessages = messages.filter(
    (message): message is ActiveMessage => message.deleted_at === null
  );
  const messagesById = new Map(
    messages.map((message) => [message.id, message])
  );

  return (
    <>
      <div
        ref={scrollContainerRef}
        data-message-scroll
        onScroll={onScroll}
        className="flex flex-1 flex-col gap-1 overflow-y-auto px-4 pt-5 pb-6 sm:px-6"
      >
        {activeMessages.map((message, index) => {
          const authorName = message.author?.name ?? "Unknown user";
          const isCompact = shouldCompactMessage(
            message,
            activeMessages[index - 1]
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
              channelKey={channelKey}
              channelRoute={channelRoute}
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
              onJumpToMessage={jumpToMessage}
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

// Keyed by its channel, so an open menu never carries over to another channel
function ChannelHeader({
  channel,
  hasMembersPane,
  isMembersPaneOpen,
  canDeleteChannel,
  onDeselectChannel,
  onEditChannel,
  onDeleteChannel,
  onOpenMembers,
  onToggleMembersPane,
}: {
  channel: ServerChannel;
  hasMembersPane: boolean;
  isMembersPaneOpen: boolean;
  canDeleteChannel: boolean;
  onDeselectChannel: () => void;
  onEditChannel: (channel: ServerChannel) => void;
  onDeleteChannel: (channel: ServerChannel) => void;
  onOpenMembers: () => void;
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
        <Hash className="size-5 shrink-0 text-muted-foreground" />
        <h1
          {...channelMenu.targetProps}
          className="truncate text-xl font-semibold text-foreground"
        >
          <button
            type="button"
            className="block w-full cursor-pointer truncate rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            onClick={() => {
              onEditChannel(channel);
            }}
          >
            {channel.title}
          </button>
        </h1>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {hasMembersPane ? null : (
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
        <div className="sm:hidden">
          <ChannelActionsMenu
            contextMenu={channelMenu}
            channel={channel}
            canDeleteChannel={canDeleteChannel}
            forceVisible
            onEditChannel={onEditChannel}
            onDeleteChannel={onDeleteChannel}
          />
        </div>
      </div>
    </div>
  );
}

export function MessagesPane({
  selectedServer,
  selectedChannel,
  selectedMessages,
  targetMessageId,
  hasLoadedMessages,
  isSidebarLoading,
  sidebarError,
  hydratedServerCount,
  isMessagesLoading,
  messagesError,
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
  const selectedChannelKey = useMemo(
    () => (selectedChannel ? resourceKey(selectedChannel) : null),
    [selectedChannel]
  );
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
  const composer = useAtomValue(messageComposerAtom, (byChannelKey) =>
    selectedChannelKey === null
      ? EMPTY_COMPOSER
      : (byChannelKey[selectedChannelKey] ?? EMPTY_COMPOSER)
  );
  const { draft, editing, sendError } = composer;
  const textChannelRef = useMemo(
    () => (selectedChannel ? ownedTextChannelRefOf(selectedChannel) : null),
    [selectedChannel]
  );
  const editingMessage = editing?.message ?? null;
  const isSending = composer.sending !== null;
  const replyTarget =
    composer.replyTo != null && composer.replyTo !== ""
      ? selectedMessages.find((message) => message.id === composer.replyTo)
      : undefined;

  function updateDraft(input: HTMLTextAreaElement) {
    if (selectedChannelKey !== null) {
      const nextDraft = input.value;
      const selection = readTextareaSelection(input);
      if (textChannelRef !== null && nextDraft !== draft) {
        noteDraftChanged(textChannelRef, nextDraft);
      }
      updateChannel(selectedChannelKey, (state) =>
        state.draft === nextDraft &&
        sameTextareaSelection(state.selection, selection)
          ? state
          : { ...state, draft: nextDraft, selection }
      );
    }
  }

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
  const previousChannelKeyRef = useRef<ResourceKey<ServerChannelId> | null>(
    null
  );
  const previousMessageCountRef = useRef(0);
  const wasAtBottomRef = useRef(true);
  const lastKnownScrollTopRef = useRef(0);
  const scrollTopByChannelKey = useAtomValue(messageScrollAtom);

  const canCompose =
    Boolean(selectedServer) &&
    selectedChannel !== undefined &&
    (sidebarError == null || sidebarError === "");
  const linkedMessage =
    targetMessageId != null && targetMessageId !== ""
      ? selectedMessages.find((message) => message.id === targetMessageId)
      : undefined;
  function getMessageLinkError() {
    if (linkedMessage) {
      if (linkedMessage.deleted_at !== null) {
        return "The linked message has been deleted.";
      }
      return null;
    }
    return "The linked message could not be found.";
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
    isMessagesLoading,
    isSidebarLoading,
    messageLinkError,
    messagesError,
    selectedChannelKey,
    targetMessageId,
  ]);

  const isSendDisabled =
    !canCompose ||
    isSending ||
    draft.trim().length === 0 ||
    (replyTarget !== undefined && replyTarget.deleted_at !== null);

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

  const saveScrollPosition = useCallback(
    (channelKey: ResourceKey<ServerChannelId> | null, scrollTop?: number) => {
      if (channelKey == null) return;

      const nextScrollTop = scrollTop ?? scrollContainerRef.current?.scrollTop;
      if (nextScrollTop == null) {
        return;
      }

      lastKnownScrollTopRef.current = nextScrollTop;
      setScrollTop(channelKey, nextScrollTop);
    },
    []
  );

  const saveCurrentScrollPosition = useCallback(() => {
    if (selectedChannelKey === null) return;

    saveScrollPosition(selectedChannelKey);
  }, [saveScrollPosition, selectedChannelKey]);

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
      (composer.focusedInput === "edit" && editingMessage)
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
    composer.focusedInput,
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

  // Showing, hiding, or resizing the members pane (including by crossing the
  // wide layout breakpoint) rewraps messages, so stay at the bottom if the
  // reader was there
  useLayoutEffect(() => {
    if (wasAtBottomRef.current) {
      scrollToBottom();
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Stay at the bottom when the members pane reflows the messages.
  }, [isMembersPaneShown, membersPaneWidth, scrollToBottom]);

  useLayoutEffect(() => {
    if (previousChannelKeyRef.current === selectedChannelKey) {
      return;
    }

    previousChannelKeyRef.current = selectedChannelKey;
    hasRestoredScrollRef.current = false;
    previousMessageCountRef.current = selectedMessages.length;
    wasAtBottomRef.current = true;
  }, [selectedChannelKey, selectedMessages.length]);

  useLayoutEffect(
    () => () => {
      // Skip saving until the channel's scroll position has been restored, so
      // a premature cleanup (e.g. StrictMode remount) doesn't persist the top.
      if (!hasRestoredScrollRef.current) {
        return;
      }

      saveScrollPosition(
        previousChannelKeyRef.current,
        lastKnownScrollTopRef.current
      );
    },
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Save the previous channel scroll position as the selected channel changes.
    [saveScrollPosition, selectedChannelKey]
  );

  useLayoutEffect(() => {
    if (previousTargetMessageIdRef.current === targetMessageId) return;
    previousTargetMessageIdRef.current = targetMessageId;
    hasRestoredScrollRef.current = false;
  }, [targetMessageId]);

  // Runs after every render because the scroll container can mount without any
  // of the values read here changing (e.g. once the sidebar finishes loading).
  useLayoutEffect(() => {
    if (
      selectedChannelKey === null ||
      isMessagesLoading ||
      (targetMessageId != null &&
        targetMessageId !== "" &&
        !hasLoadedMessages) ||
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
    const savedScrollTop = scrollTopByChannelKey[selectedChannelKey];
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
    } else if (savedScrollTop === undefined) {
      scrollToBottom();
    } else {
      element.scrollTop = savedScrollTop;
    }

    lastKnownScrollTopRef.current = element.scrollTop;
    wasAtBottomRef.current = isAtBottom(element);
    saveCurrentScrollPosition();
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

    lastKnownScrollTopRef.current = element.scrollTop;
    wasAtBottomRef.current = isAtBottom(element);
    saveCurrentScrollPosition();
    previousMessageCountRef.current = nextMessageCount;
  }, [
    isAtBottom,
    saveCurrentScrollPosition,
    scrollToBottom,
    selectedChannelKey,
    selectedMessages,
  ]);

  function handleMessagesScroll() {
    if (selectedChannelKey === null) return;

    const element = scrollContainerRef.current;
    if (!element) return;

    lastKnownScrollTopRef.current = element.scrollTop;
    wasAtBottomRef.current = isAtBottom(element);
    saveCurrentScrollPosition();
  }

  async function handleSubmit() {
    const nextBody = draft.trim();

    if (!nextBody || !canCompose || selectedChannelKey === null || isSending) {
      return;
    }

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
      draft === "" &&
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
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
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
    if (hydratedServerCount === 0) {
      return (
        <div className="flex flex-1 items-center justify-center px-6">
          <div className="max-w-md rounded-3xl border border-border/70 bg-background/80 p-6 text-center shadow-sm backdrop-blur">
            <h2 className="text-lg font-semibold">No servers yet</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Join or create a server to start browsing channels and messages.
            </p>
          </div>
        </div>
      );
    }
    if (!selectedServer || !selectedChannel) {
      return (
        <div className="flex flex-1 items-center justify-center px-6">
          <div className="max-w-md rounded-3xl border border-border/70 bg-background/80 p-6 text-center shadow-sm backdrop-blur">
            <h2 className="text-lg font-semibold">No channel selected</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Pick a channel in the sidebar to load its conversation.
            </p>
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
              Loading #{selectedChannel.title}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Pulling the latest messages from the channel.
            </p>
          </div>
        </div>
      );
    }
    if (selectedMessages.some((message) => message.deleted_at === null)) {
      const channelKey = resourceKey(selectedChannel);
      return (
        <MessageList
          key={channelKey}
          channelKey={channelKey}
          channelRoute={{
            screen: "channel",
            serverRef: selectedServer.server,
            channelId: selectedChannel.id,
          }}
          messages={selectedMessages}
          scrollContainerRef={scrollContainerRef}
          composerRef={textareaRef}
          onScroll={handleMessagesScroll}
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
            This channel is quiet right now. Once someone posts, messages will
            appear here.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
          {selectedServer && selectedChannel ? (
            <ChannelHeader
              key={selectedChannelKey}
              channel={selectedChannel}
              hasMembersPane={hasMembersPane}
              isMembersPaneOpen={isMembersPaneOpen}
              canDeleteChannel={canDeleteChannel}
              onDeselectChannel={onDeselectChannel}
              onEditChannel={onEditChannel}
              onDeleteChannel={setChannelPendingDelete}
              onOpenMembers={onOpenMembers}
              onToggleMembersPane={handleToggleMembersPane}
            />
          ) : (
            <div className="flex min-h-9 items-center justify-between gap-3">
              <h1 className="text-xl font-semibold text-foreground">
                Choose a channel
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

          {canCompose ? (
            <div className="relative border-t border-border/70 bg-background px-4 py-2 sm:px-6">
              {textChannelRef === null ? null : (
                <TypingIndicator
                  textChannelRef={textChannelRef}
                  activeAccount={activeAccount}
                />
              )}
              <button
                type="button"
                className="group mb-1 flex h-2 w-full cursor-row-resize items-start justify-center"
                onPointerDown={handleComposerResizeStart}
                aria-label="Resize message input"
              >
                <span className="h-1.5 w-10 rounded-full bg-border/80 transition-colors group-hover:bg-muted-foreground/50" />
              </button>
              {replyTarget ? (
                <div className="mb-2 flex min-w-0 items-center gap-2 rounded-xl bg-muted/55 px-4 py-2 text-xs text-muted-foreground">
                  <span className="shrink-0">
                    Replying to{" "}
                    <span className="font-medium text-foreground">
                      {replyTarget.author?.name ?? "Unknown user"}
                    </span>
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
              <form
                className="flex items-end gap-3 rounded-3xl bg-muted/55 px-4 py-3 transition-colors focus-within:bg-muted/70"
                onSubmit={handleFormSubmit}
              >
                <Textarea
                  ref={textareaRef}
                  value={draft}
                  onChange={(event) => {
                    updateDraft(event.currentTarget);
                  }}
                  onFocus={() => {
                    if (selectedChannelKey === null) return;
                    updateChannel(selectedChannelKey, (state) =>
                      state.focusedInput === "draft"
                        ? state
                        : { ...state, focusedInput: "draft" }
                    );
                  }}
                  onSelect={(event) => {
                    updateDraft(event.currentTarget);
                  }}
                  onKeyDown={(event) => {
                    void handleKeyDown(event);
                  }}
                  placeholder={`Message #${selectedChannel.title}`}
                  className="min-h-12 resize-none border-0 bg-transparent px-0 py-0.5 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
                  style={{ height: `${composerHeight}px` }}
                  disabled={isSending}
                />
                <Button
                  type="submit"
                  size="icon"
                  className="mb-0.5 size-10 rounded-2xl sm:hidden"
                  disabled={isSendDisabled}
                  aria-label={isSending ? "Sending message" : "Send message"}
                >
                  <SendHorizonal className="size-4" />
                </Button>
              </form>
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
