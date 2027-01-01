import { useAtomValue } from "@effect/atom-react";
import { threadTitle } from "@runelink/sdk";
import type { ServerThread } from "@runelink/sdk";
import { CircleDot, CircleSlash, MessageSquare } from "lucide-react";
import { memo } from "react";
import { HighlightedText } from "@/components/HighlightedText";
import { NavigationLink } from "@/components/NavigationLink";
import { ThreadActionsMenu } from "@/components/threads/ThreadActionsMenu";
import { getAppRoutePath } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import { usePostPrefetch } from "@/lib/channel-prefetch";
import { threadRoute } from "@/lib/conversation";
import { formatTimestamp } from "@/lib/format-timestamp";
import { hourCycleAtom } from "@/lib/hour-cycle";
import { messageText } from "@/lib/message-preview";
import { creatorMatch } from "@/lib/post-list-store";
import type { PostListQuery } from "@/lib/post-list-query";
import { rangeOf } from "@/lib/text-range";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { useAuthorName } from "@/lib/use-user-name";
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

/**
 * A post in its forum's list, with its menu as a context menu. Memoized, as the
 * list renders again while it scrolls.
 */
export const PostCard = memo(PostCardContent);

function PostCardContent({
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
  const hourCycle = useAtomValue(hourCycleAtom);
  const contextMenu = useContextActionsMenu();
  const prefetchProps = usePostPrefetch(thread);
  const route = threadRoute(thread);
  const title = threadTitle(thread);
  const starter = thread.starter_preview;
  const profile = starter?.profile ?? null;
  const creatorName = useAuthorName({
    host: thread.host,
    author: thread.creator,
    profile,
  });
  // Null without a filter, or if only the username matched
  const nameMatch =
    query.creator === "" || (thread.creator === null && profile === null)
      ? null
      : creatorMatch(query, creatorName, thread.creator).shownName;
  const activeAt = thread.latest_message?.created_at ?? thread.created_at;
  return (
    <>
      <NavigationLink
        {...contextMenu.targetProps}
        {...prefetchProps}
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
        <h3
          className={cn(
            "font-semibold text-foreground max-sm:pr-20",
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
            messageText(starter.body)
          )}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <PostStatus
            thread={thread}
            // In the card's corner on small screens, where that is close enough
            className="max-sm:absolute max-sm:top-3 max-sm:right-3"
          />
          <span
            className={cn(
              "max-w-full font-medium break-words",
              thread.creator === null
                ? "italic"
                : nameMatch === null && "text-foreground/80"
            )}
          >
            <HighlightedText text={creatorName} range={nameMatch} />
          </span>
          <span className="inline-flex items-center gap-1">
            <MessageSquare className="size-3" />
            {thread.message_count === 1
              ? "1 reply"
              : `${thread.message_count} replies`}
          </span>
          <span>Active {formatTimestamp(activeAt, hourCycle)}</span>
        </div>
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
