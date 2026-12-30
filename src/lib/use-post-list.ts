import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import { useEffect, useEffectEvent, useLayoutEffect } from "react";
import {
  loadPostList,
  postListOf,
  postListsAtom,
  refreshPostList,
  setPostQuery,
} from "@/lib/post-list-store";
import type { PostListQuery } from "@/lib/post-list-query";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { connectionAtom } from "@/lib/runelink-session";
import { unloadedThreadActivityAtom } from "@/lib/thread-state";
import { runPromise } from "@/lib/runtime";

/**
 * A forum's list, which loads for the query, and, if `reloadOnOpen`, refreshes
 * each time it's shown or reconnects, as on opening the forum. Activity in
 * posts not loaded refreshes it.
 */
export function usePostList(
  channel: ForumServerChannel,
  query: PostListQuery,
  reloadOnOpen: boolean
) {
  // Before the list is painted or loads
  useLayoutEffect(() => {
    setPostQuery(channel, query);
  }, [channel, query]);
  const key = resourceKey({ host: channel.host, id: channel.id });
  const list = useAtomValue(postListsAtom, (lists) =>
    postListOf(lists, channel)
  );
  const isConnected = useAtomValue(
    connectionAtom,
    (state) => state.status === "connected"
  );
  const queryKey = JSON.stringify(list.query);
  const load = useEffectEvent(() => {
    void runPromise(loadPostList(channel, reloadOnOpen));
  });
  useEffect(() => {
    if (isConnected) load();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Loads again for another channel or query.
  }, [key, queryKey, isConnected]);
  const activity = useAtomValue(unloadedThreadActivityAtom);
  const refresh = useEffectEvent(() => {
    if (isConnected) void runPromise(refreshPostList(channel));
  });
  // Also after a refresh or page that activity meanwhile left behind
  useEffect(() => {
    refresh();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Checks again as any of these change.
  }, [key, activity, list.activity, list.next]);
  return list;
}
