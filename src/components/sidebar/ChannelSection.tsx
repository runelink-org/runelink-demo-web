import { useAtomValue } from "@effect/atom-react";
import { resourceKey, serverRefOf, textChannelRefOf } from "@runelink/sdk";
import type {
  ServerChannel,
  ServerChannelId,
  ServerChannelKind,
  ServerChannelMove,
  ServerThread,
  ServerThreadId,
  ServerWithChannels,
} from "@runelink/sdk";
import { FolderPlus, Hash, Plus } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CategoryListItem } from "@/components/sidebar/CategoryListItem";
import { ChannelListItem } from "@/components/sidebar/ChannelListItem";
import { ThreadListItem } from "@/components/threads/ThreadListItem";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { ancestorIds, planDrop, visibleRows } from "@/lib/channel-tree";
import type { ChannelRow, DropTarget } from "@/lib/channel-tree";
import {
  collapsedIdsByServerKeyAtom,
  setCollapsedIds,
} from "@/lib/collapsed-categories";
import { cn } from "@/lib/utils";
import type { RequestEffect } from "@/lib/runelink-session";
import * as Effect from "effect/Effect";
import { toastFailure } from "@/lib/toast-failure";
import { runPromise } from "@/lib/runtime";
import { sameUserRef } from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { hasReadPosition, readPositionsAtom } from "@/lib/read-positions-store";
import { threadsAtom, threadsOfChannel } from "@/lib/thread-state";
import type { TextServerChannel } from "@/lib/runelink-store-utils";

const NO_COLLAPSED_IDS: ReadonlySet<ServerChannelId> = new Set();
const INDENT_PX = 14;
// A channel's threads hang from a line beneath its icon, whose center is past
// the row's border and padding, and curve into rows that start where their
// titles line up with the channel's
const THREAD_LINE_PX = 1 + 12 + 8;
const THREAD_INDENT_PX = 30;
// From the top of the first thread up to just beneath the channel's icon
const THREAD_LINE_RISE_PX = 13;
const THREAD_CURVE_PX = 8;
const LINE_CLASS_NAME =
  "pointer-events-none absolute border-sidebar-foreground/25";
// How far a pressed pointer moves before a click becomes a drag
const DRAG_THRESHOLD_PX = 5;
// A drag this close to the top or bottom of the list scrolls it, faster
// towards the edge
const AUTO_SCROLL_EDGE_PX = 48;
const AUTO_SCROLL_MAX_PX_PER_MS = 0.6;

type ChannelSectionProps = {
  selectedServer: ServerWithChannels | null;
  selectedChannelId: ServerChannelId | null;
  // The open thread, beneath the selected channel
  selectedThreadId: ServerThreadId | null;
  isLoading: boolean;
  error: string | null;
  isSelectedServerHydrating: boolean;
  canManageChannels: boolean;
  onOpenCreateChannel: (
    kind: ServerChannelKind,
    parentChannelId: ServerChannelId | null
  ) => void;
  onSelectChannel: (channel: ServerChannel) => void;
  onDeleteChannel: (channel: ServerChannel) => void;
  onEditChannel: (channel: ServerChannel) => void;
  onMoveChannel: (
    channel: ServerChannel,
    channelMove: ServerChannelMove
  ) => RequestEffect<void>;
  onSelectThread: (thread: ServerThread) => void;
  onOpenThreadSettings: (thread: ServerThread) => void;
};

type ChannelThreadRowsProps = {
  channel: TextServerChannel;
  indentPx: number;
  selectedThreadId: ServerThreadId | null;
  canManageChannels: boolean;
  onSelectThread: (thread: ServerThread) => void;
  onOpenThreadSettings: (thread: ServerThread) => void;
};

// The threads beneath a channel that the user is in and that aren't
// archived
function ChannelThreadRows({
  channel,
  indentPx,
  selectedThreadId,
  canManageChannels,
  onSelectThread,
  onOpenThreadSettings,
}: ChannelThreadRowsProps) {
  const threads = useAtomValue(threadsAtom, (state) =>
    threadsOfChannel(state, serverRefOf(channel), channel.id)
  );
  const readPositions = useAtomValue(readPositionsAtom);
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const shown = threads.filter(
    (thread) =>
      thread.archived_at === null &&
      hasReadPosition(readPositions, textChannelRefOf(thread))
  );
  if (shown.length === 0) return null;
  return (
    <div role="group">
      {shown.map((thread, index) => (
        <div
          key={thread.id}
          role="treeitem"
          data-thread-row
          className="relative rounded-2xl py-0.5"
          style={{ paddingLeft: indentPx + THREAD_INDENT_PX }}
        >
          {/* Down from the channel or the thread above, and on to the next
          thread, beside the curve, since overlapping it would darken it */}
          <span
            aria-hidden
            className={cn(LINE_CLASS_NAME, "border-l-[1.5px]")}
            style={{
              top: index === 0 ? -THREAD_LINE_RISE_PX : 0,
              bottom:
                index === shown.length - 1
                  ? `calc(50% + ${THREAD_CURVE_PX}px)`
                  : 0,
              left: indentPx + THREAD_LINE_PX,
            }}
          />
          <span
            aria-hidden
            className={cn(
              LINE_CLASS_NAME,
              "bottom-1/2 border-b-[1.5px] border-l-[1.5px]"
            )}
            style={{
              top: `calc(50% - ${THREAD_CURVE_PX}px)`,
              left: indentPx + THREAD_LINE_PX,
              width: THREAD_INDENT_PX - THREAD_LINE_PX,
              borderBottomLeftRadius: THREAD_CURVE_PX,
            }}
          />
          <ThreadListItem
            thread={thread}
            isSelected={thread.id === selectedThreadId}
            indentPx={indentPx + THREAD_INDENT_PX}
            canManage={
              canManageChannels || sameUserRef(activeAccount, thread.creator)
            }
            onSelect={onSelectThread}
            onOpenSettings={onOpenThreadSettings}
          />
        </div>
      ))}
    </div>
  );
}

type DragState = {
  channelId: ServerChannelId;
  pointerId: number;
  isTouch: boolean;
  target: DropTarget | null;
};

type Point = { x: number; y: number };

type PressState = {
  channelId: ServerChannelId;
  pointerId: number;
  startX: number;
  startY: number;
};

// Where a pointer would drop
function getCategoryPlacement(fraction: number, hasVisibleChildren: boolean) {
  if (fraction < 0.3) return "before";
  if (fraction > 0.7 && !hasVisibleChildren) return "after";
  return "inside";
}

function dropTargetAt(
  channels: readonly ServerChannel[],
  rows: ChannelRow[],
  draggedId: ServerChannelId,
  clientX: number,
  clientY: number
): DropTarget | null {
  const element = document.elementFromPoint(clientX, clientY);
  // Threads aren't in the tree, so channels don't move among them
  if (element?.closest("[data-thread-row]")) return null;
  const row = element?.closest<HTMLElement>("[data-channel-row]");
  if (!row) {
    // Rows are contiguous, so the rest of the tree is the space below them
    return element?.closest("[data-channel-tree]")
      ? { channelId: null, placement: "root-end" }
      : null;
  }
  const channel = channels.find((c) => c.id === row.dataset.channelRow);
  if (!channel) {
    return null;
  }

  const rect = row.getBoundingClientRect();
  const fraction = (clientY - rect.top) / rect.height;
  let target: DropTarget;
  if (channel.kind === "category") {
    // Below an expanded category, its first child is the next drop target
    const hasVisibleChildren = rows.some(
      (r) => r.channel.parent_channel_id === channel.id
    );
    const placement = getCategoryPlacement(fraction, hasVisibleChildren);
    target = { channelId: channel.id, placement };
  } else {
    target = {
      channelId: channel.id,
      placement: fraction < 0.5 ? "before" : "after",
    };
  }

  return planDrop(channels, draggedId, target) ? target : null;
}

export function ChannelSection({
  selectedServer,
  selectedChannelId,
  selectedThreadId,
  isLoading,
  error: loadError,
  isSelectedServerHydrating,
  canManageChannels,
  onOpenCreateChannel,
  onSelectChannel,
  onDeleteChannel,
  onEditChannel,
  onMoveChannel,
  onSelectThread,
  onOpenThreadSettings,
}: ChannelSectionProps) {
  const backgroundMenu = useContextActionsMenu();

  const [drag, setDrag] = useState<DragState | null>(null);
  // A pressed row that hasn't moved far enough to drag yet
  const pressRef = useRef<PressState | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const dragPointRef = useRef<Point>({ x: 0, y: 0 });
  // Set when a drag ends, so the click that follows doesn't select the row
  const suppressClickRef = useRef(false);
  const channels = selectedServer?.channels ?? [];
  const collapsedIds =
    useAtomValue(collapsedIdsByServerKeyAtom, (state) =>
      selectedServer ? state[resourceKey(selectedServer.server)] : undefined
    ) ?? NO_COLLAPSED_IDS;
  const rows = visibleRows(channels, collapsedIds, selectedChannelId);

  const createChannelTooltip = canManageChannels
    ? "Create Channel"
    : "Only server admins can create channels.";

  const isDragging = drag !== null;
  useEffect(() => {
    const list = listRef.current;
    if (!isDragging || !list) return undefined;
    let lastTime = performance.now();
    let frame = requestAnimationFrame(function follow(time) {
      const { x, y } = dragPointRef.current;
      if (labelRef.current) {
        labelRef.current.style.left = `${x}px`;
        labelRef.current.style.top = `${y}px`;
      }
      const { top, bottom } = list.getBoundingClientRect();
      const depth =
        Math.max(0, y - (bottom - AUTO_SCROLL_EDGE_PX)) -
        Math.max(0, top + AUTO_SCROLL_EDGE_PX - y);
      const fraction = Math.max(-1, Math.min(1, depth / AUTO_SCROLL_EDGE_PX));
      list.scrollTop +=
        fraction * AUTO_SCROLL_MAX_PX_PER_MS * (time - lastTime);
      lastTime = time;
      frame = requestAnimationFrame(follow);
    });
    // Sent to the document if the row was removed, such as by a deletion
    const endIfRemoved = (event: PointerEvent) => {
      if (event.target === document) setDrag(null);
    };
    document.addEventListener("lostpointercapture", endIfRemoved);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("lostpointercapture", endIfRemoved);
    };
  }, [isDragging]);

  function toggleCollapsed(channel: ServerChannel, isCollapsed: boolean) {
    const next = new Set(collapsedIds);
    if (isCollapsed) {
      // A category shown collapsed by a collapsed ancestor expands with it
      for (const id of [channel.id, ...ancestorIds(channels, channel.id)]) {
        next.delete(id);
      }
    } else {
      next.add(channel.id);
    }
    setCollapsedIds(resourceKey(serverRefOf(channel)), next);
  }

  function handlePointerDown(
    event: React.PointerEvent<HTMLDivElement>,
    channel: ServerChannel
  ) {
    suppressClickRef.current = false;
    const { target, currentTarget } = event;
    if (
      !canManageChannels ||
      event.button !== 0 ||
      !(target instanceof Element) ||
      // Inside the row's open menu, which React bubbles events from
      !currentTarget.contains(target) ||
      // A long press drags anywhere on the item but not around it, while other
      // presses on the item's actions menu open it
      (event.pointerType === "touch"
        ? target === currentTarget
        : target.closest("[aria-haspopup]") !== null)
    ) {
      return;
    }
    pressRef.current = {
      channelId: channel.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  }

  function updateDrag(current: DragState) {
    const { x, y } = dragPointRef.current;
    const target = dropTargetAt(channels, rows, current.channelId, x, y);
    if (
      current !== drag ||
      target?.channelId !== drag.target?.channelId ||
      target?.placement !== drag.target?.placement
    ) {
      setDrag({ ...current, target });
    }
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const point = { x: event.clientX, y: event.clientY };
    if (drag) {
      if (event.pointerId !== drag.pointerId) return;
      dragPointRef.current = point;
      updateDrag(drag);
      return;
    }
    const press = pressRef.current;
    if (
      !press ||
      press.pointerId !== event.pointerId ||
      Math.hypot(point.x - press.startX, point.y - press.startY) <
        DRAG_THRESHOLD_PX
    ) {
      return;
    }
    pressRef.current = null;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragPointRef.current = point;
    updateDrag({
      channelId: press.channelId,
      pointerId: press.pointerId,
      isTouch: event.pointerType === "touch",
      target: null,
    });
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    pressRef.current = null;
    if (event.pointerId !== drag?.pointerId) {
      return;
    }
    setDrag(null);
    suppressClickRef.current = true;

    const channel = channels.find((c) => c.id === drag.channelId);
    const channelMove =
      drag.target && planDrop(channels, drag.channelId, drag.target);
    if (!channel || !channelMove) {
      return;
    }
    const parentId = channelMove.parent_channel_id;
    if (parentId != null && parentId !== "") {
      // Reveal the moved channel in its new category
      const next = new Set(collapsedIds);
      next.delete(parentId);
      setCollapsedIds(resourceKey(serverRefOf(channel)), next);
    }
    void runPromise(
      onMoveChannel(channel, channelMove).pipe(
        Effect.catch((error) =>
          Effect.sync(() =>
            toastFailure(`Couldn't move ${channel.title}`, error)
          )
        )
      )
    );
  }

  function renderChannelTree() {
    if (loadError != null && loadError !== "") {
      return (
        <div className="rounded-2xl border border-destructive/15 bg-destructive/5 px-4 py-3 text-sm text-sidebar-foreground/80">
          {loadError}
        </div>
      );
    }
    if (isLoading) {
      return (
        <div className="rounded-2xl border border-sidebar-border/70 bg-sidebar-accent/70 px-4 py-3 text-sm text-sidebar-foreground/70">
          Loading servers and channels...
        </div>
      );
    }
    if (selectedServer) {
      if (isSelectedServerHydrating) {
        return (
          <div className="rounded-2xl border border-sidebar-border/70 bg-sidebar-accent/70 px-4 py-3 text-sm text-sidebar-foreground/70">
            Loading channels...
          </div>
        );
      }
      if (channels.length === 0) {
        return (
          <div className="flex items-center justify-between gap-2 px-2">
            <p className="text-sm text-sidebar-foreground/70">Add Channel</p>
            <span className="inline-flex" title={createChannelTooltip}>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-7 rounded-xl text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                onClick={() => {
                  onOpenCreateChannel("text", null);
                }}
                disabled={!canManageChannels}
                aria-label={createChannelTooltip}
              >
                <Plus className="size-4" />
              </Button>
            </span>
          </div>
        );
      }
      return (
        <div className="relative" role="tree">
          {rows.map(({ channel, depth, isCollapsed }) => {
            const indentPx = depth * INDENT_PX;
            const isDragged = drag?.channelId === channel.id;
            const placement =
              drag?.target?.channelId === channel.id
                ? drag.target.placement
                : null;

            return (
              <Fragment key={channel.id}>
                <div
                  role="treeitem"
                  data-channel-row={channel.id}
                  className={cn(
                    "relative rounded-2xl py-0.5",
                    canManageChannels && "select-none",
                    isDragged && "cursor-grabbing opacity-50",
                    placement === "inside" &&
                      "bg-primary/10 ring-2 ring-primary/40"
                  )}
                  style={{ paddingLeft: indentPx }}
                  onPointerDown={(event) => {
                    handlePointerDown(event, channel);
                  }}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={() => {
                    pressRef.current = null;
                  }}
                  onLostPointerCapture={(event) => {
                    // A touch is first captured by the element it pressed,
                    // which loses it to the row as the drag starts
                    if (event.target === event.currentTarget) setDrag(null);
                  }}
                  onClickCapture={(event) => {
                    if (suppressClickRef.current && event.detail !== 0) {
                      suppressClickRef.current = false;
                      event.preventDefault();
                      event.stopPropagation();
                    }
                  }}
                >
                  {placement === "before" || placement === "after" ? (
                    <div
                      aria-hidden
                      className={cn(
                        "pointer-events-none absolute right-1 z-10 h-0.5 rounded-full bg-primary",
                        placement === "before" ? "-top-px" : "-bottom-px"
                      )}
                      style={{ left: indentPx }}
                    />
                  ) : null}

                  {channel.kind === "category" ? (
                    <CategoryListItem
                      channel={channel}
                      isCollapsed={isCollapsed}
                      canManageChannels={canManageChannels}
                      onToggleCollapsed={() => {
                        toggleCollapsed(channel, isCollapsed);
                      }}
                      onCreateChild={(kind) => {
                        onOpenCreateChannel(kind, channel.id);
                      }}
                      onDeleteChannel={onDeleteChannel}
                      onEditChannel={onEditChannel}
                    />
                  ) : (
                    <ChannelListItem
                      channel={channel}
                      // Posts aren't listed, so their forum stays selected
                      isSelected={
                        channel.id === selectedChannelId &&
                        (selectedThreadId === null || channel.kind === "forum")
                      }
                      indentPx={indentPx}
                      canDeleteChannel={canManageChannels}
                      onSelect={onSelectChannel}
                      onDeleteChannel={onDeleteChannel}
                      onEditChannel={onEditChannel}
                    />
                  )}
                </div>
                {channel.kind === "text" ? (
                  <ChannelThreadRows
                    channel={channel}
                    indentPx={indentPx}
                    selectedThreadId={
                      channel.id === selectedChannelId ? selectedThreadId : null
                    }
                    canManageChannels={canManageChannels}
                    onSelectThread={onSelectThread}
                    onOpenThreadSettings={onOpenThreadSettings}
                  />
                ) : null}
              </Fragment>
            );
          })}
          {drag?.target?.placement === "root-end" ? (
            <div
              aria-hidden
              className="pointer-events-none absolute right-1 -bottom-px left-0 h-0.5 rounded-full bg-primary"
            />
          ) : null}
        </div>
      );
    }
    return (
      <div className="rounded-2xl border border-dashed border-sidebar-border bg-sidebar-accent/50 px-4 py-3 text-sm text-sidebar-foreground/70">
        Pick a server to see its channels.
      </div>
    );
  }

  return (
    <div
      {...(selectedServer ? backgroundMenu.targetProps : {})}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-9"
        onScroll={() => {
          if (drag) updateDrag(drag);
        }}
        data-channel-tree
        data-sidebar-scroll
      >
        {renderChannelTree()}
      </div>
      {drag?.isTouch
        ? createPortal(
            // Above the finger, which covers the row, and out of sight until
            // it's first placed
            <div
              ref={labelRef}
              aria-hidden
              className="pointer-events-none fixed top-0 z-50 max-w-48 -translate-x-1/2 -translate-y-[calc(100%+1.5rem)] truncate rounded-xl bg-popover px-3 py-2 text-sm font-medium text-popover-foreground shadow-md ring-1 ring-foreground/10"
            >
              {channels.find((c) => c.id === drag.channelId)?.title}
            </div>,
            document.body
          )
        : null}
      <DropdownMenu {...backgroundMenu.menuProps}>
        <DropdownMenuContent
          anchor={backgroundMenu.anchor}
          align="start"
          sideOffset={0}
          className="w-64"
        >
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            // Shown disabled to non-admins too, so the menu is never empty
            disabled={!canManageChannels}
            onClick={() => {
              onOpenCreateChannel("text", null);
            }}
          >
            <Hash className="size-4" />
            <span className="font-medium">Create Channel</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            disabled={!canManageChannels}
            onClick={() => {
              onOpenCreateChannel("category", null);
            }}
          >
            <FolderPlus className="size-4" />
            <span className="font-medium">Create Category</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
