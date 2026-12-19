import { useAtomValue } from "@effect/atom-react";
import { serverRefOf } from "@runelink/sdk";
import type { Message, ServerThread } from "@runelink/sdk";
import type { AppRoute } from "@/lib/app-route";
import { useEffect } from "react";
import type { TextServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { fetchThreadOfStarter } from "@/lib/threads-store";
import { findThreadOfStarter, threadsAtom } from "@/lib/thread-state";

/**
 * The thread a message in a channel started, if it started one, and the route
 * that opens it. An archived thread is fetched, and only its route is known
 * until it loads.
 */
export function useStartedThread(
  channel: TextServerChannel | null,
  message: Message
): { thread: ServerThread | undefined; route: AppRoute } | null {
  const thread = useAtomValue(threadsAtom, (state) =>
    channel === null
      ? undefined
      : findThreadOfStarter(state, message.host, message.id)
  );
  const threadId = thread?.id ?? message.thread_id;
  const isMissing =
    channel !== null && thread === undefined && threadId !== null;
  // Such as an archived thread, so that its card shows it
  useEffect(() => {
    if (isMissing && threadId !== null) {
      void runPromise(
        fetchThreadOfStarter({ host: message.host, id: threadId })
      );
    }
  }, [isMissing, message.host, threadId]);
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
