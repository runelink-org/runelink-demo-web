import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type {
  ResourceKey,
  ServerChannelId,
  ServerThread,
  UserRef,
} from "@runelink/sdk";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import type { Range, VirtualItem } from "@tanstack/react-virtual";
import { LoaderCircle } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { PostCard } from "@/components/forums/PostCard";
import { Button } from "@/components/ui/button";
import { sameUserRef } from "@/lib/account-storage";
import type { AppRoute } from "@/lib/app-route";
import type { PostListQuery } from "@/lib/post-list-query";
import {
  isPostRead,
  listedPosts,
  loadPostPage,
  postScrollOf,
  setPostScroll,
} from "@/lib/post-list-store";
import type { PostList as PostListState } from "@/lib/post-list-store";
import { readPositionsAtom } from "@/lib/read-positions-store";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { threadsAtom } from "@/lib/thread-state";
import { useNameSources } from "@/lib/use-user-name";

// About what most cards measure, for those not shown yet
const CARD_HEIGHT_PX = 120;
const CARD_GAP_PX = 8;
// What a forum's cards measured when its list was last shown, so that coming
// back to it scrolls to just where the reader was
const measuredCards = new Map<ResourceKey<ServerChannelId>, VirtualItem[]>();

function emptyListText(query: PostListQuery): string {
  if (query.joined !== "any" || query.title !== "" || query.creator !== "") {
    return "No posts match these filters.";
  }
  if (query.status === "open") return "No open posts.";
  if (query.status === "closed") return "No closed posts.";
  return "No posts yet.";
}

/**
 * The cards of a forum's posts, which scroll along with the controls above
 * them. Only the cards near the view are mounted, so that a long list opens as
 * fast as a short one.
 */
export function PostList({
  channel,
  list,
  canManage,
  activeAccount,
  onOpenRoute,
  onDelete,
  children,
}: {
  channel: ForumServerChannel;
  list: PostListState;
  // Whether the user can edit the channel
  canManage: boolean;
  activeAccount: UserRef | null;
  onOpenRoute: (route: AppRoute) => void;
  onDelete: (thread: ServerThread) => void;
  children: ReactNode;
}) {
  const threads = useAtomValue(threadsAtom);
  const readPositions = useAtomValue(readPositionsAtom);
  const nameSources = useNameSources();
  // Kept while scrolling, which renders this again
  const posts = useMemo(
    () => listedPosts(threads, readPositions, nameSources, channel, list),
    [threads, readPositions, nameSources, channel, list]
  );
  const scrollerRef = useRef<HTMLDivElement>(null);
  const cardsRef = useRef<HTMLDivElement>(null);
  // How far the cards are below the top of the scroller, which changes as the
  // controls above them wrap
  const [cardsTop, setCardsTop] = useState(0);
  // The post that the reader's place was last noted by
  const notedRef = useRef<{ id: string; index: number } | null>(null);
  const keepPlace = useEffectEvent(() => {
    const noted = notedRef.current;
    if (noted && posts.at(noted.index)?.id === noted.id) {
      // No post moved in above it, but its sort position may be another, such
      // as once all posts are read
      noteScroll();
      return;
    }
    const place = postScrollOf(channel, posts);
    const scroller = scrollerRef.current;
    const offsetTop = cardsRef.current?.offsetTop ?? 0;
    if (!place || !scroller) return;
    notedRef.current = { id: posts[place.index].id, index: place.index };
    // oxlint-disable-next-line eslint/no-use-before-define -- It runs after rendering, but its effect has to come first.
    const instance = virtualizer;
    // Updates measurementsCache for cards that just mounted
    instance.getTotalSize();
    const { start } = instance.measurementsCache[place.index];
    scroller.scrollTop = offsetTop + start - cardsTop - place.offset;
  });
  // On coming back to the list, such as from a post, and as posts above the
  // reader come and go. Comes before the virtualizer's own effects, which start
  // from where the list is scrolled.
  useLayoutEffect(() => {
    keepPlace();
  }, [posts]);
  // The post with focus in its card, or in the menu opened from it
  const focusedIdRef = useRef<string | null>(null);
  // Kept while scrolling, as a new one has every card laid out again
  const getPostId = useCallback((index: number) => posts[index].id, [posts]);
  // Keeps the focused card mounted, so that keys go on scrolling the list, and
  // its menu stays open
  const shownIndexes = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      const focused = posts.findIndex(({ id }) => id === focusedIdRef.current);
      if (focused === -1 || indexes.includes(focused)) return indexes;
      return focused < range.startIndex
        ? [focused, ...indexes]
        : [...indexes, focused];
    },
    [posts]
  );
  // oxlint-disable-next-line react/incompatible-library -- Its functions are only called here, not passed to memoized components.
  const virtualizer = useVirtualizer({
    count: posts.length,
    getScrollElement: () => scrollerRef.current,
    getItemKey: getPostId,
    rangeExtractor: shownIndexes,
    estimateSize: () => CARD_HEIGHT_PX,
    gap: CARD_GAP_PX,
    scrollMargin: cardsTop,
    overscan: 3,
    initialMeasurementsCache: measuredCards.get(resourceKey(channel)),
  });
  useEffect(
    () => () => {
      measuredCards.set(resourceKey(channel), virtualizer.takeSnapshot());
    },
    [channel, virtualizer]
  );
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- Anything rendered may move the cards, and setting the same number does nothing.
  useLayoutEffect(() => {
    setCardsTop(cardsRef.current?.offsetTop ?? 0);
  });

  function noteScroll() {
    const scrollTop = scrollerRef.current?.scrollTop ?? 0;
    const first =
      scrollTop === 0
        ? undefined
        : virtualizer.getVirtualItemForOffset(scrollTop);
    // The card after it, if any, as its top keeps its place while the cards
    // above it are measured again
    const place =
      first && (virtualizer.measurementsCache.at(first.index + 1) ?? first);
    if (!place) {
      notedRef.current = null;
      setPostScroll(channel, null);
      return;
    }
    const thread = posts[place.index];
    notedRef.current = { id: thread.id, index: place.index };
    setPostScroll(channel, { thread, offset: place.start - scrollTop });
  }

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
        <div
          ref={cardsRef}
          className="relative"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map(({ index, key, start }) => {
            const thread = posts[index];
            return (
              <div
                key={key}
                ref={virtualizer.measureElement}
                data-index={index}
                className="absolute inset-x-0"
                style={{ top: start - cardsTop }}
                onFocus={() => {
                  focusedIdRef.current = thread.id;
                }}
                onBlur={() => {
                  focusedIdRef.current = null;
                }}
              >
                <PostCard
                  thread={thread}
                  query={list.query}
                  // Closed posts all are read, so a list of only them stays
                  // clear
                  isGrayedOut={
                    list.query.status !== "closed" &&
                    isPostRead(readPositions, channel, thread, activeAccount)
                  }
                  canManage={
                    canManage || sameUserRef(activeAccount, thread.creator)
                  }
                  onOpenRoute={onOpenRoute}
                  onDelete={onDelete}
                />
              </div>
            );
          })}
        </div>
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
    <div
      ref={scrollerRef}
      onScroll={noteScroll}
      className="relative min-h-0 flex-1 overflow-y-auto bg-background px-4 py-4 [overflow-anchor:none] sm:px-6"
    >
      <div className="flex w-full flex-col gap-4">
        {children}
        {renderPosts()}
      </div>
    </div>
  );
}
