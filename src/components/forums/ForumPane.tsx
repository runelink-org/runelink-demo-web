import { useAtomValue } from "@effect/atom-react";
import { serverRefOf } from "@runelink/sdk";
import type { ServerChannel, ServerThread, UserRef } from "@runelink/sdk";
import {
  ArrowLeft,
  CheckCheck,
  Ellipsis,
  LoaderCircle,
  MessagesSquare,
  Plus,
  Settings,
} from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { HeaderTitleButton } from "@/components/HeaderTitleButton";
import { NavigationLink } from "@/components/NavigationLink";
import { PostCard } from "@/components/forums/PostCard";
import { PostListControls } from "@/components/forums/PostListControls";
import { DeleteThreadsDialog } from "@/components/threads/DeleteThreadsDialog";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { sameUserRef } from "@/lib/account-storage";
import { getAppRoutePath } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import {
  isPostRead,
  listedPosts,
  loadPostPage,
  postScrollOf,
  setPostQuery,
  setPostScroll,
} from "@/lib/post-list-store";
import type { PostListQuery } from "@/lib/post-list-query";
import {
  markForumRead,
  readPositionsAtom,
  selectForumUnreadCount,
} from "@/lib/read-positions-store";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { threadsAtom } from "@/lib/thread-state";
import { usersAtom } from "@/lib/users-store";
import { usePostList } from "@/lib/use-post-list";

function cardsOf(scroller: HTMLElement): HTMLElement[] {
  return [...scroller.querySelectorAll<HTMLElement>("[data-post-id]")];
}

// The topmost post in view, of those its cards show, and how far its top
// is below the top of the view, or null at the top
function topPostOf(
  scroller: HTMLElement,
  posts: readonly ServerThread[]
): { thread: ServerThread; offset: number } | null {
  if (scroller.scrollTop === 0) return null;
  const { top } = scroller.getBoundingClientRect();
  const cards = cardsOf(scroller);
  const index = cards.findIndex(
    (card) => card.getBoundingClientRect().bottom > top
  );
  const thread = posts.at(index);
  if (index === -1 || thread === undefined) return null;
  return { thread, offset: cards[index].getBoundingClientRect().top - top };
}

function emptyListText(query: PostListQuery): string {
  if (query.joined !== "any" || query.title !== "" || query.creator !== "") {
    return "No posts match these filters.";
  }
  if (query.status === "open") return "No open posts.";
  if (query.status === "closed") return "No closed posts.";
  return "No posts yet.";
}

/**
 * A forum's posts, as cards sorted and filtered by the query in the URL, with
 * more loading as they scroll.
 */
export function ForumPane({
  channel,
  query,
  onQueryChange,
  canManage,
  activeAccount,
  onOpenRoute,
  onDeselectChannel,
  onEditChannel,
}: {
  channel: ForumServerChannel;
  query: PostListQuery;
  onQueryChange: (query: PostListQuery) => void;
  // Whether the user can edit the channel
  canManage: boolean;
  activeAccount: UserRef | null;
  onOpenRoute: (route: AppRoute) => void;
  onDeselectChannel: () => void;
  onEditChannel: (channel: ServerChannel) => void;
}) {
  // Before the list is painted or loads
  useLayoutEffect(() => {
    setPostQuery(channel, query);
  }, [channel, query]);
  const list = usePostList(channel, true);
  const [postPendingDelete, setPostPendingDelete] =
    useState<ServerThread | null>(null);
  const threads = useAtomValue(threadsAtom);
  const readPositions = useAtomValue(readPositionsAtom);
  const { userByRefKey } = useAtomValue(usersAtom);
  const posts = listedPosts(
    threads,
    readPositions,
    userByRefKey,
    channel,
    list
  );
  // Where the reader was, restored once the list first shows, as on coming
  // back to it from a post
  const scrollerRef = useRef<HTMLDivElement>(null);
  const hasRestoredScrollRef = useRef(false);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (hasRestoredScrollRef.current || scroller === null || !list.isLoaded) {
      return;
    }
    hasRestoredScrollRef.current = true;
    const target = postScrollOf(channel, posts);
    const card = target === null ? undefined : cardsOf(scroller)[target.index];
    if (target === null || card === undefined) return;
    scroller.scrollTop +=
      card.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      target.offset;
  }, [channel, list.isLoaded, posts]);
  const newPostRoute: AppRoute = {
    screen: "new-post",
    serverRef: serverRefOf(channel),
    channelId: channel.id,
  };
  // Loads the next page once the end of the list scrolls into view. Keyed by
  // the count, so that a page too short to scroll loads the one after it.
  const observeEnd = useCallback(
    (element: HTMLElement | null) => {
      if (element === null) return undefined;
      const observer = new IntersectionObserver((entries) => {
        if (entries.at(-1)?.isIntersecting === true) {
          void runPromise(loadPostPage(channel, "next"));
        }
      });
      observer.observe(element);
      return () => {
        observer.disconnect();
      };
    },
    [channel]
  );

  function renderPosts() {
    if (!list.isLoaded) {
      return list.error === null ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          Loading posts...
        </p>
      ) : (
        <div className="rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {list.error}
        </div>
      );
    }
    if (posts.length === 0 && list.next === null) {
      return (
        <div className="rounded-2xl border border-border/70 bg-muted/30 px-4 py-10 text-center text-sm text-muted-foreground">
          {emptyListText(list.query)}
        </div>
      );
    }
    return (
      <div className="space-y-2">
        {posts.map((thread) => (
          <PostCard
            key={thread.id}
            thread={thread}
            query={list.query}
            // Closed posts all are read, so a list of only them stays clear
            isGrayedOut={
              list.query.status !== "closed" &&
              isPostRead(readPositions, channel, thread, activeAccount)
            }
            canManage={canManage || sameUserRef(activeAccount, thread.creator)}
            onOpenRoute={onOpenRoute}
            onDelete={setPostPendingDelete}
          />
        ))}
        {list.error === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {list.error}
          </p>
        )}
        {list.next === null ? null : (
          <div
            key={posts.length}
            ref={list.error === null ? observeEnd : undefined}
            className="flex justify-center py-2"
          >
            {list.isLoading ? (
              <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  void runPromise(loadPostPage(channel, "next"));
                }}
              >
                Load More
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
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
            <MessagesSquare className="size-5 shrink-0 text-muted-foreground" />
            <h1 className="truncate text-xl font-semibold text-foreground">
              <HeaderTitleButton
                title={channel.title}
                onClick={() => {
                  onEditChannel(channel);
                }}
              />
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <NavigationLink
              href={getAppRoutePath(newPostRoute)}
              onNavigate={() => {
                onOpenRoute(newPostRoute);
              }}
              className={buttonVariants({ size: "sm" })}
            >
              <Plus className="size-4" />
              New Post
            </NavigationLink>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-9 rounded-full"
                    aria-label={`Open ${channel.title} menu`}
                  />
                }
              >
                <Ellipsis className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem
                  className="cursor-pointer gap-3 rounded-xl px-3 py-2"
                  disabled={
                    selectForumUnreadCount(readPositions, channel) === 0
                  }
                  onClick={() => {
                    void runPromise(markForumRead(channel));
                  }}
                >
                  <CheckCheck className="size-4" />
                  <span className="font-medium">Mark All as Read</span>
                </DropdownMenuItem>
                {canManage ? (
                  <DropdownMenuItem
                    className="cursor-pointer gap-3 rounded-xl px-3 py-2"
                    onClick={() => {
                      onEditChannel(channel);
                    }}
                  >
                    <Settings className="size-4" />
                    <span className="font-medium">Channel Settings</span>
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      <div
        ref={scrollerRef}
        onScroll={(event) => {
          if (hasRestoredScrollRef.current) {
            setPostScroll(channel, topPostOf(event.currentTarget, posts));
          }
        }}
        className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-4 sm:px-6"
      >
        <div className="flex w-full flex-col gap-4">
          <PostListControls query={query} onChange={onQueryChange} />
          {renderPosts()}
        </div>
      </div>
      <DeleteThreadsDialog
        threads={postPendingDelete === null ? null : [postPendingDelete]}
        isPost
        onOpenChange={(open) => {
          if (!open) setPostPendingDelete(null);
        }}
      />
    </section>
  );
}
