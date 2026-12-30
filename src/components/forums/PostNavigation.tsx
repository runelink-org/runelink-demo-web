import { useAtomValue } from "@effect/atom-react";
import { serverRefOf } from "@runelink/sdk";
import type { ServerThread } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { getState } from "@/lib/atom-registry";
import { threadOriginRoute } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import { threadRoute } from "@/lib/conversation";
import {
  adjacentPosts,
  isUnreadKnown,
  keepPostOrder,
  loadPostPage,
  postListOf,
  postListsAtom,
  setPostQuery,
} from "@/lib/post-list-store";
import { DEFAULT_POST_LIST_QUERY } from "@/lib/post-list-query";
import { readPositionsAtom } from "@/lib/read-positions-store";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { threadsAtom } from "@/lib/thread-state";
import { usersAtom } from "@/lib/users-store";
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
  useLayoutEffect(() => {
    const origin = threadOriginRoute(
      serverRefOf(channel),
      channel.id,
      window.history.state
    );
    setPostQuery(channel, origin?.postListQuery ?? DEFAULT_POST_LIST_QUERY);
  }, [channel]);
  const list = usePostList(channel, false);
  const threads = useAtomValue(threadsAtom);
  const readPositions = useAtomValue(readPositionsAtom);
  const { userByRefKey } = useAtomValue(usersAtom);
  const [isFinding, setIsFinding] = useState(false);
  const isMounted = useIsMounted();
  // In a layout effect, to come before the post is marked read
  const isKnown = isUnreadKnown(readPositions, channel);
  useLayoutEffect(() => {
    if (isKnown) keepPostOrder(channel);
  }, [channel, isKnown]);
  const { previous, next } = adjacentPosts(
    threads,
    readPositions,
    userByRefKey,
    channel,
    list,
    thread
  );
  const canFindNext = next !== undefined || list.next !== null;

  // Loads pages until one has the next post or the list ends
  const findNext = Effect.gen(function* () {
    for (;;) {
      const current = postListOf(getState(postListsAtom), channel);
      const found = adjacentPosts(
        getState(threadsAtom),
        getState(readPositionsAtom),
        getState(usersAtom).userByRefKey,
        channel,
        current,
        thread
      ).next;
      if (
        found !== undefined ||
        current.next === null ||
        current.error !== null
      ) {
        return found;
      }
      yield* loadPostPage(channel, "next");
      // Another load was running, so wait for it
      if (postListOf(getState(postListsAtom), channel).isLoading) {
        yield* Effect.sleep("100 millis");
      }
    }
  });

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
          void runPromise(
            findNext.pipe(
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
