import { useAtomValue } from "@effect/atom-react";
import { serverRefOf, textChannelRefOf, threadTitle } from "@runelink/sdk";
import type { ServerThread, ServerThreadId } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  Copy,
  LogIn,
  LogOut,
  Trash2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { CopyOtherSubmenu } from "@/components/CopyOtherSubmenu";
import type { CopyOption } from "@/components/CopyOtherSubmenu";
import { NavigationLink } from "@/components/NavigationLink";
import { SidebarActionsMenu } from "@/components/sidebar/SidebarActionsMenu";
import { DeleteThreadsDialog } from "@/components/threads/DeleteThreadsDialog";
import { ThreadActionsMenu } from "@/components/threads/ThreadActionsMenu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { sameUserRef } from "@/lib/account-storage";
import { getAppRoutePath } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { useLinkPrefetch } from "@/lib/channel-prefetch";
import { copyToClipboard } from "@/lib/clipboard";
import { formatThreadCliPath } from "@/lib/cli-path";
import { formatTimestamp } from "@/lib/format-timestamp";
import { hourCycleAtom } from "@/lib/hour-cycle";
import { threadRoute } from "@/lib/conversation";
import { hasReadPosition, readPositionsAtom } from "@/lib/read-positions-store";
import { requestFailureMessage } from "@/lib/request-failure";
import { connectionAtom } from "@/lib/runelink-session";
import type { RequestEffect } from "@/lib/runelink-session";
import type { ParentServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { threadsAtom, threadsOfChannel } from "@/lib/thread-state";
import {
  forEachThread,
  joinThread,
  leaveThread,
  loadChannelThreads,
  updateThread,
} from "@/lib/threads-store";
import { toastThreadFailures } from "@/lib/toast-failure";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type ChannelThreadsTableProps = {
  channel: ParentServerChannel;
  // Whether the user can edit the channel, and so manage all of its threads
  canManage: boolean;
  onOpenRoute: (route: AppRoute) => void;
};

type BulkAction = {
  label: string;
  verb: string;
  Icon: LucideIcon;
  targets: readonly ServerThread[];
  run: (thread: ServerThread) => RequestEffect<void>;
};

function archivedLabel(thread: ServerThread, isPost: boolean): string {
  if (thread.archived_at === null) return isPost ? "Open" : "Active";
  return isPost ? "Closed" : "Archived";
}

function emptyMessage(
  isLoading: boolean,
  showAll: boolean,
  isPost: boolean
): string {
  if (isLoading) return isPost ? "Loading posts..." : "Loading threads...";
  if (showAll) {
    return isPost ? "This forum has no posts." : "This channel has no threads.";
  }
  return isPost
    ? "You aren't in any of this forum's open posts."
    : "You aren't in any of this channel's active threads.";
}

const MENU_BUTTON_CLASS_NAME =
  "text-muted-foreground/55 hover:bg-background hover:text-foreground";

function ChannelThreadsTableRow({
  thread,
  isSelected,
  isJoined,
  canManage,
  onSelectedChange,
  onOpenRoute,
  onDelete,
  bulkMenuItems,
  isPost,
}: {
  thread: ServerThread;
  isSelected: boolean;
  isJoined: boolean;
  // Whether the user started it or can edit its channel
  canManage: boolean;
  onSelectedChange: (isSelected: boolean) => void;
  onOpenRoute: (route: AppRoute) => void;
  onDelete: (() => void) | undefined;
  bulkMenuItems: ReactNode;
  // Whether it's a post, which closes rather than archives
  isPost: boolean;
}) {
  const hourCycle = useAtomValue(hourCycleAtom);
  const contextMenu = useContextActionsMenu();
  const route = threadRoute(thread);
  const prefetchProps = useLinkPrefetch(route);
  return (
    <TableRow
      {...contextMenu.targetProps}
      className="group"
      data-state={isSelected ? "selected" : undefined}
    >
      <TableCell className="pl-4">
        <Checkbox
          aria-label={`Select ${threadTitle(thread)}`}
          checked={isSelected}
          onCheckedChange={onSelectedChange}
        />
      </TableCell>
      <TableCell className="max-w-80">
        <NavigationLink
          {...prefetchProps}
          href={getAppRoutePath(route)}
          onNavigate={() => {
            onOpenRoute(route);
          }}
          className="block truncate font-medium hover:underline"
        >
          {threadTitle(thread)}
        </NavigationLink>
      </TableCell>
      <TableCell>{thread.message_count}</TableCell>
      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
        {thread.latest_message
          ? formatTimestamp(thread.latest_message.created_at, hourCycle)
          : "None"}
      </TableCell>
      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
        {[archivedLabel(thread, isPost), isJoined ? "Joined" : null]
          .filter((part) => part !== null)
          .join(" · ")}
      </TableCell>
      <TableCell className="w-0 pr-3 text-right">
        {isSelected && bulkMenuItems !== null ? (
          <SidebarActionsMenu
            contextMenu={contextMenu}
            label={isPost ? "selected posts" : "selected threads"}
            contentClassName="w-64"
            forceVisible
            className={MENU_BUTTON_CLASS_NAME}
          >
            {bulkMenuItems}
          </SidebarActionsMenu>
        ) : (
          <ThreadActionsMenu
            contextMenu={contextMenu}
            thread={thread}
            canManage={canManage}
            isPost={isPost}
            forceVisible
            className={MENU_BUTTON_CLASS_NAME}
            onOpenSettings={() => {
              onOpenRoute({ ...route, screen: "thread-settings" });
            }}
            onDelete={onDelete}
          />
        )}
      </TableCell>
    </TableRow>
  );
}

/** The threads beneath a channel, to act on several at once. */
export function ChannelThreadsTable({
  channel,
  canManage,
  onOpenRoute,
}: ChannelThreadsTableProps) {
  const threads = useAtomValue(threadsAtom, (state) =>
    threadsOfChannel(state, serverRefOf(channel), channel.id)
  );
  const readPositions = useAtomValue(readPositionsAtom);
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const isPost = channel.kind === "forum";
  const singularNoun = isPost ? "Post" : "Thread";
  const pluralNoun = `${singularNoun}s`;
  const [showAll, setShowAll] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<ServerThreadId>>(
    new Set()
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isActing, setIsActing] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<
    readonly ServerThread[] | null
  >(null);

  const isConnected = useAtomValue(
    connectionAtom,
    (state) => state.status === "connected"
  );
  const { host, id: channelId, server_id: serverId } = channel;
  // Loaded again on reconnecting, for changes missed meanwhile
  useEffect(() => {
    if (!isConnected) return undefined;
    let isCancelled = false;
    void runPromise(
      loadChannelThreads({ host, id: channelId, server_id: serverId }).pipe(
        Effect.match({
          onSuccess: () => {
            if (!isCancelled) setLoadError(null);
          },
          onFailure: (error) => {
            if (!isCancelled) setLoadError(requestFailureMessage(error));
          },
        }),
        Effect.ensuring(
          Effect.sync(() => {
            if (!isCancelled) setIsLoading(false);
          })
        )
      )
    );
    return () => {
      isCancelled = true;
    };
  }, [host, channelId, serverId, isConnected]);

  const isJoined = (thread: ServerThread) =>
    hasReadPosition(readPositions, textChannelRefOf(thread));
  const canManageThread = (thread: ServerThread) =>
    canManage || sameUserRef(activeAccount, thread.creator);
  // By default, those in the sidebar
  const shown = showAll
    ? threads
    : threads.filter(
        (thread) => thread.archived_at === null && isJoined(thread)
      );
  const selected = shown.filter((thread) => selectedIds.has(thread.id));
  const toJoin = selected.filter((thread) => !isJoined(thread));
  const toLeave = selected.filter(isJoined);
  const toArchive = selected.filter(
    (thread) => thread.archived_at === null && canManageThread(thread)
  );
  const toReopen = selected.filter(
    (thread) => thread.archived_at !== null && canManageThread(thread)
  );
  const isAllSelected = shown.length > 0 && selected.length === shown.length;

  function setSelected(id: ServerThreadId, isSelected: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (isSelected) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  const actions: readonly BulkAction[] = [
    {
      label: "Join",
      verb: "join",
      Icon: LogIn,
      targets: toJoin,
      run: joinThread,
    },
    {
      label: "Leave",
      verb: "leave",
      Icon: LogOut,
      targets: toLeave,
      run: leaveThread,
    },
    {
      label: isPost ? "Close" : "Archive",
      verb: isPost ? "close" : "archive",
      Icon: Archive,
      targets: toArchive,
      run: (thread: ServerThread) => updateThread(thread, { archived: true }),
    },
    {
      label: "Reopen",
      verb: "reopen",
      Icon: ArchiveRestore,
      targets: toReopen,
      run: (thread: ServerThread) => updateThread(thread, { archived: false }),
    },
  ].filter((action) => action.targets.length > 0);

  function runAction({ verb, targets, run }: BulkAction) {
    setIsActing(true);
    void runPromise(
      forEachThread(targets, run).pipe(
        Effect.tap((failures) =>
          Effect.sync(() => {
            toastThreadFailures(
              verb,
              singularNoun.toLowerCase(),
              failures,
              targets.length
            );
          })
        ),
        Effect.ensuring(
          Effect.sync(() => {
            setIsActing(false);
          })
        )
      )
    );
  }

  const copyOptions: CopyOption[] = [
    {
      label: `${singularNoun} Links`,
      value: selected
        .map(
          (thread) =>
            new URL(
              getAppRoutePath(threadRoute(thread)),
              window.location.origin
            ).href
        )
        .join("\n"),
      successLabel: `Copied ${singularNoun.toLowerCase()} links.`,
    },
    {
      label: `${singularNoun} IDs`,
      value: selected.map((thread) => thread.id).join("\n"),
      successLabel: `Copied ${singularNoun.toLowerCase()} IDs.`,
    },
  ];

  // Opened from a selected row while several are selected, in place of the
  // row's own menu
  const bulkMenuItems =
    selected.length > 1 ? (
      <>
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.verb}
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            disabled={isActing}
            onClick={() => {
              runAction(action);
            }}
          >
            <action.Icon className="size-4" />
            <span className="font-medium">
              {action.label} {pluralNoun} ({action.targets.length})
            </span>
          </DropdownMenuItem>
        ))}
        <CopyOtherSubmenu
          label={`Copy (${selected.length})`}
          options={copyOptions}
        />
        {canManage ? (
          <DropdownMenuItem
            variant="destructive"
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            disabled={isActing}
            onClick={() => {
              setPendingDelete(selected);
            }}
          >
            <Trash2 className="size-4" />
            <span className="font-medium">
              Delete {pluralNoun} ({selected.length})
            </span>
          </DropdownMenuItem>
        ) : null}
      </>
    ) : null;

  if (loadError !== null && threads.length === 0) {
    return (
      <div className="rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
        {loadError}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto flex items-center gap-2">
          <Switch
            id="show-all-threads"
            checked={showAll}
            onCheckedChange={setShowAll}
          />
          <Label htmlFor="show-all-threads">
            Show all {pluralNoun.toLowerCase()}
          </Label>
        </div>
        {selected.length === 0 ? null : (
          <>
            {actions.map((action) => (
              <Button
                key={action.verb}
                type="button"
                variant="outline"
                size="sm"
                disabled={isActing}
                onClick={() => {
                  runAction(action);
                }}
              >
                {action.label} {pluralNoun} ({action.targets.length})
              </Button>
            ))}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button type="button" variant="outline" size="sm" />}
              >
                <Copy className="size-4" />
                Copy ({selected.length})
                <ChevronDown className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {copyOptions.map((option) => (
                  <DropdownMenuItem
                    key={option.label}
                    className="cursor-pointer rounded-xl px-3 py-2"
                    onClick={() => {
                      void copyToClipboard(option.value, option.successLabel);
                    }}
                  >
                    {option.label}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem
                  className="cursor-pointer rounded-xl px-3 py-2"
                  // The CLI takes one thread at a time
                  disabled={selected.length > 1}
                  onClick={() => {
                    const [only] = selected;
                    if (only !== undefined) {
                      void copyToClipboard(
                        formatThreadCliPath(only),
                        "Copied CLI path."
                      );
                    }
                  }}
                >
                  Path for CLI
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {canManage ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={isActing}
                onClick={() => {
                  setPendingDelete(selected);
                }}
              >
                Delete {pluralNoun} ({selected.length})
              </Button>
            ) : null}
          </>
        )}
      </div>
      {loadError === null ? null : (
        // The threads loaded before may be missing some
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      )}
      {shown.length === 0 ? (
        <div className="rounded-2xl border border-border/70 bg-muted/30 px-4 py-10 text-center text-sm text-muted-foreground">
          {emptyMessage(isLoading, showAll, isPost)}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border/70 bg-background/80">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-0 pl-4">
                  <Checkbox
                    aria-label={`Select all ${pluralNoun.toLowerCase()}`}
                    checked={isAllSelected}
                    indeterminate={selected.length > 0 && !isAllSelected}
                    onCheckedChange={(checked) => {
                      setSelectedIds(
                        checked
                          ? new Set(shown.map((thread) => thread.id))
                          : new Set()
                      );
                    }}
                  />
                </TableHead>
                <TableHead>{singularNoun}</TableHead>
                <TableHead>Messages</TableHead>
                <TableHead>Last Message</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-0 pr-3" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((thread) => (
                <ChannelThreadsTableRow
                  key={thread.id}
                  thread={thread}
                  isSelected={selectedIds.has(thread.id)}
                  isJoined={isJoined(thread)}
                  canManage={canManageThread(thread)}
                  onSelectedChange={(isSelected) => {
                    setSelected(thread.id, isSelected);
                  }}
                  onOpenRoute={onOpenRoute}
                  onDelete={
                    canManage
                      ? () => {
                          setPendingDelete([thread]);
                        }
                      : undefined
                  }
                  bulkMenuItems={bulkMenuItems}
                  isPost={isPost}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <DeleteThreadsDialog
        threads={pendingDelete}
        isPost={isPost}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        onDeleted={(deleted) => {
          setSelectedIds((current) => {
            const next = new Set(current);
            for (const thread of deleted) next.delete(thread.id);
            return next;
          });
        }}
      />
    </div>
  );
}
