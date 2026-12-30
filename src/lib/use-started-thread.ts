import { useAtomValue } from "@effect/atom-react";
import { resourceKey, serverRefOf } from "@runelink/sdk";
import type { Message, ServerThread } from "@runelink/sdk";
import type { AppRoute } from "@/lib/app-route";
import { useEffect } from "react";
import type { TextServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { fetchThreadOfStarter } from "@/lib/threads-store";
import { threadByStarterKeyAtom } from "@/lib/thread-state";

/**
 * The thread a message in a channel started, if it started one, and the route
 * that opens it. An archived thread is fetched, and only its route is known
 * until it loads.
 */
export function useStartedThread(
  channel: TextServerChannel | null,
  message: Message
): { thread: ServerThread | undefined; route: AppRoute } | null {
  const thread = useAtomValue(threadByStarterKeyAtom, (threadByStarterKey) =>
    channel === null ? undefined : threadByStarterKey.get(resourceKey(message))
  );
  const threadId = thread?.id ?? message.thread_id;
  const isMissing =
    channel !== null && thread === undefined && threadId !== null;
  const serverId = channel?.server_id;
  // Such as an archived thread, so that its card shows it
  useEffect(() => {
    if (isMissing && threadId !== null && serverId !== undefined) {
      void runPromise(
        fetchThreadOfStarter(
          { host: message.host, id: serverId },
          { host: message.host, id: threadId }
        )
      );
    }
  }, [isMissing, message.host, serverId, threadId]);
  if (channel === null || threadId === null) return null;
  return {
    thread,
    route: {
      screen: "thread",
      serverRef: serverRefOf(channel),
      channelId: channel.id,
      threadId,
    },
  };
}
