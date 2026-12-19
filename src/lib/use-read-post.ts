import { useAtomValue } from "@effect/atom-react";
import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type { ServerThread, UserRef } from "@runelink/sdk";
import { useEffect, useEffectEvent, useRef } from "react";
import { isStarterRead, starterPositionOf } from "@/lib/post-list-store";
import { markMessageRead, readPositionsAtom } from "@/lib/read-positions-store";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";

/**
 * Marks an open post's starter message read, once the tab is visible.
 * Its replies are read as in any thread the user is in.
 */
export function useReadPost(
  post: { thread: ServerThread; channel: ForumServerChannel } | null,
  account: UserRef | null
): void {
  // Null until read positions are loaded, with the channel's, which marking
  // needs
  const isUnread = useAtomValue(readPositionsAtom, (state) => {
    if (!state.isLoaded) return null;
    if (post === null) return false;
    const key = resourceKey(textChannelRefOf(post.channel));
    if (!(key in state.summaryByTextChannelKey)) return null;
    return !isStarterRead(state, post.channel, post.thread, account);
  });
  // The post marked on its own, once while it's open and positions stay
  // loaded, so that a mark the host rejects isn't sent again each time the
  // position is fetched again. Showing the tab again tries again.
  const markedKeyRef = useRef<string | null>(null);
  const mark = useEffectEvent((key: string) => {
    if (post === null || document.visibilityState !== "visible") return;
    const starter = starterPositionOf(post.thread);
    if (starter === null) return;
    markedKeyRef.current = key;
    void runPromise(markMessageRead(textChannelRefOf(post.channel), starter));
  });
  // On opening a post again or another one, on loading positions again,
  // as on reconnecting or switching accounts, and on showing the tab while
  // unread
  const threadKey = post === null ? null : resourceKey(post.thread);
  useEffect(() => {
    if (isUnread === null || threadKey === null) markedKeyRef.current = null;
    if (threadKey === null || isUnread !== true) return undefined;
    if (markedKeyRef.current !== threadKey) mark(threadKey);
    const markIfVisible = () => {
      mark(threadKey);
    };
    document.addEventListener("visibilitychange", markIfVisible);
    return () => {
      document.removeEventListener("visibilitychange", markIfVisible);
    };
  }, [threadKey, isUnread]);
}
