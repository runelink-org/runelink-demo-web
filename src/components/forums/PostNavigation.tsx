import { useAtomValue } from "@effect/atom-react";
import { serverRefOf } from "@runelink/sdk";
import type { ServerThread } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { threadOriginRoute } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import { useAdjacentPostPrefetch } from "@/lib/channel-prefetch";
import { threadRoute } from "@/lib/conversation";
import {
  NO_ADJACENT_POSTS,
  adjacentPosts,
  findNextPost,
  isUnreadKnown,
  keepPostOrder,
} from "@/lib/post-list-store";
import { DEFAULT_POST_LIST_QUERY } from "@/lib/post-list-query";
import { readPositionsAtom } from "@/lib/read-positions-store";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { threadsAtom } from "@/lib/thread-state";
import { runOrToast } from "@/lib/toast-failure";
import { useNameSources } from "@/lib/use-user-name";
import { useIsMounted } from "@/lib/use-is-mounted";
import { usePostList } from "@/lib/use-post-list";

/**
 * Moves to the posts before and after one, as the forum's list it was opened
 * from sorts and filters them, loading more of the list to find the next one.
 */
export function PostNavigation({
  channel,
  thread,
  onOpenRoute,
}: {
  channel: ForumServerChannel;
  thread: ServerThread;
  onOpenRoute: (route: AppRoute) => void;
}) {
  const [query] = useState(
    () =>
      threadOriginRoute(serverRefOf(channel), channel.id, window.history.state)
        ?.postListQuery ?? DEFAULT_POST_LIST_QUERY
  );
  const list = usePostList(channel, query, false);
  const threads = useAtomValue(threadsAtom);
  const readPositions = useAtomValue(readPositionsAtom);
  const nameSources = useNameSources();
  const [isFinding, setIsFinding] = useState(false);
  const isMounted = useIsMounted();
  // In a layout effect, to come before the post is marked read
  const isKnown = isUnreadKnown(readPositions, channel);
  useLayoutEffect(() => {
    if (isKnown) keepPostOrder(channel);
  }, [channel, isKnown]);
  const adjacent = adjacentPosts(
    threads,
    readPositions,
    nameSources,
    channel,
    list,
    thread
  );
  // Every post sorts as unread until the read position is known
  useAdjacentPostPrefetch(
    channel,
    list,
    isKnown ? adjacent : NO_ADJACENT_POSTS
  );
  const previous = adjacent.previous.at(0);
  const next = adjacent.next.at(0);
  const canFindNext = next !== undefined || list.next !== null;

  return (
    <div className="flex items-center">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-9 rounded-full"
        aria-label="Previous post"
        disabled={previous === undefined}
        onClick={() => {
          if (previous !== undefined) onOpenRoute(threadRoute(previous));
        }}
      >
        <ChevronUp className="size-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-9 rounded-full"
        aria-label="Next post"
        disabled={!canFindNext || isFinding}
        onClick={() => {
          if (next !== undefined) {
            onOpenRoute(threadRoute(next));
            return;
          }
          setIsFinding(true);
          runOrToast(
            "Couldn't load the next post",
            findNextPost(channel, thread).pipe(
              Effect.tap((found) =>
                Effect.sync(() => {
                  // Not once the reader moved on meanwhile
                  if (found !== undefined && isMounted()) {
                    onOpenRoute(threadRoute(found));
                  }
                })
              ),
              Effect.ensuring(
                Effect.sync(() => {
                  if (isMounted()) setIsFinding(false);
                })
              )
            )
          );
        }}
      >
        <ChevronDown className="size-4" />
      </Button>
    </div>
  );
}
