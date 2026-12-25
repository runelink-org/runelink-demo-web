import { threadTitle } from "@runelink/sdk";
import type { ServerThread } from "@runelink/sdk";
import { CircleDot, CircleSlash, MessageSquare } from "lucide-react";
import { NavigationLink } from "@/components/NavigationLink";
import { ThreadActionsMenu } from "@/components/threads/ThreadActionsMenu";
import { getAppRoutePath } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import { threadRoute } from "@/lib/conversation";
import { formatTimestamp } from "@/lib/format-timestamp";
import { markdownText } from "@/lib/markdown";
import { creatorMatch, rangeOf } from "@/lib/post-list-store";
import type { PostListQuery } from "@/lib/post-list-store";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { useUserName } from "@/lib/use-user-name";
import { cn } from "@/lib/utils";

/** Whether a post is open or closed, in its color. */
export function PostStatus({
  thread,
  className,
}: {
  thread: ServerThread;
  className?: string;
}) {
  const isOpen = thread.archived_at === null;
  const Icon = isOpen ? CircleDot : CircleSlash;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        isOpen
          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
          : "bg-destructive/10 text-destructive",
        className
      )}
    >
      <Icon className="size-3" />
      {isOpen ? "Open" : "Closed"}
    </span>
  );
}

/** Text with a part of it highlighted, if any. */
function HighlightedText({
  text,
  range,
}: {
  text: string;
  range: { start: number; end: number } | null;
}) {
  if (range === null) return text;
  return (
    <>
      {text.slice(0, range.start)}
      <mark className="rounded-xs bg-amber-400/35 font-semibold text-foreground">
        {text.slice(range.start, range.end)}
      </mark>
      {text.slice(range.end)}
    </>
  );
}

/** A post in its forum's list, with its menu as a context menu. */
export function PostCard({
  thread,
  query,
  isGrayedOut,
  canManage,
  onOpenRoute,
  onDelete,
}: {
  thread: ServerThread;
  // Of the list, as the card shows what its text filters matched
  query: PostListQuery;
  isGrayedOut: boolean;
  // Whether the user created it or can edit its forum
  canManage: boolean;
  onOpenRoute: (route: AppRoute) => void;
  onDelete: (thread: ServerThread) => void;
}) {
  const contextMenu = useContextActionsMenu();
  const route = threadRoute(thread);
  const title = threadTitle(thread);
  const creatorName = useUserName(thread.creator);
  // Null without a filter
  const match =
    thread.creator === null || query.creator === ""
      ? null
      : creatorMatch(query, creatorName, thread.creator);
  const starter = thread.starter_preview;
  const activeAt = thread.latest_message?.created_at ?? thread.created_at;
  return (
    <>
      <NavigationLink
        {...contextMenu.targetProps}
        data-post-id={thread.id}
        href={getAppRoutePath(route)}
        onNavigate={() => {
          onOpenRoute(route);
        }}
        className={cn(
          "relative block select-none rounded-2xl border border-border/70 bg-background px-4 py-3 transition hover:border-border hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isGrayedOut &&
            "opacity-55 hover:opacity-100 focus-visible:opacity-100"
        )}
      >
        <PostStatus thread={thread} className="absolute top-3 right-3" />
        <h3
          className={cn(
            "pr-20 font-semibold text-foreground",
            // Whole while searched, so that what matched shows
            query.title === "" ? "truncate" : "break-words"
          )}
        >
          <HighlightedText
            text={title}
            range={query.title === "" ? null : rangeOf(title, query.title)}
          />
        </h3>
        <p className="mt-1 line-clamp-2 text-sm break-words text-muted-foreground">
          {starter === null || starter.body === null ? (
            <span className="italic">The message was deleted</span>
          ) : (
            markdownText(starter.body)
          )}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span
            className={cn(
              "font-medium",
              thread.creator === null
                ? "italic"
                : match === null && "text-foreground/80"
            )}
          >
            <HighlightedText
              text={creatorName}
              range={match?.shownName ?? null}
            />
          </span>
          <span className="inline-flex items-center gap-1">
            <MessageSquare className="size-3" />
            {thread.message_count === 1
              ? "1 reply"
              : `${thread.message_count} replies`}
          </span>
          <span>Active {formatTimestamp(activeAt)}</span>
        </div>
        {thread.creator === null || match === null ? null : (
          <p className="mt-0.5 text-xs break-all text-muted-foreground">
            <HighlightedText
              text={`${thread.creator.name}@${thread.creator.host}`}
              range={match.userRef}
            />
          </p>
        )}
      </NavigationLink>
      {contextMenu.hasOpenedMenu ? (
        <ThreadActionsMenu
          contextMenu={contextMenu}
          thread={thread}
          canManage={canManage}
          isPost
          // Without its button, as the card opens it
          className="hidden"
          onOpenSettings={() => {
            onOpenRoute({ ...route, screen: "thread-settings" });
          }}
          onDelete={canManage ? onDelete : undefined}
        />
      ) : null}
    </>
  );
}
