import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type {
  Host,
  MessageId,
  ResourceKey,
  ServerChannelId,
  ServerRef,
  ServerThread,
  ServerThreadId,
  TextChannelRef,
} from "@runelink/sdk";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Atom from "effect/reactivity/Atom";
import { stateAtom } from "@/lib/atom-registry";
import { compareTimestamps } from "@/lib/resource-version";

// The threads this client knows of: the active ones of each server, and those
// loaded since, such as a channel's archived ones
export type ThreadsState = {
  threadByKey: Record<ResourceKey<ServerThreadId>, ServerThread>;
};

export const initialThreadsState: ThreadsState = { threadByKey: {} };

export const threadsAtom = stateAtom(initialThreadsState);

// Counts messages in threads this client hasn't loaded, which may have moved in
// post lists that are showing
export const unloadedThreadActivityAtom = stateAtom(0);

export function findThreadOfTextChannel(
  state: ThreadsState,
  textChannelRef: TextChannelRef
): ServerThread | undefined {
  const key = resourceKey(textChannelRef);
  return Object.values(state.threadByKey).find(
    (thread) => resourceKey(textChannelRefOf(thread)) === key
  );
}

/** The thread started from a message in the parent's text channel. */
export function findThreadOfStarter(
  state: ThreadsState,
  host: Host,
  messageId: MessageId
): ServerThread | undefined {
  return Object.values(state.threadByKey).find(
    (thread) => thread.host === host && thread.starter_message_id === messageId
  );
}

/**
 * The threads by the messages they were started from, for each message of a
 * list to look up rather than search for whenever any thread changes.
 */
export const threadByStarterKeyAtom = Atom.make(
  (get) =>
    new Map(
      Object.values(get(threadsAtom).threadByKey).flatMap((thread) =>
        thread.starter_message_id === null
          ? []
          : [
              [
                resourceKey({
                  host: thread.host,
                  id: thread.starter_message_id,
                }),
                thread,
              ] as const,
            ]
      )
    )
);

/** Whether a thread is in a server, and beneath a channel, if given. */
export function isThreadOf(
  thread: ServerThread,
  serverRef: ServerRef,
  channelId?: ServerChannelId
): boolean {
  return (
    thread.host === serverRef.host &&
    thread.server_id === serverRef.id &&
    (channelId === undefined || thread.parent_channel_id === channelId)
  );
}

// When it was started or last replied to, as the host orders them
function lastActiveAt(thread: ServerThread): string {
  return thread.latest_message?.created_at ?? thread.created_at;
}

const byLatestActivity = Order.make<ServerThread>((a, b) => {
  const byTime = compareTimestamps(lastActiveAt(b), lastActiveAt(a));
  return byTime === 0 ? Order.String(b.id, a.id) : Order.Number(byTime, 0);
});

/** A channel's threads, most recently active first. */
export function threadsOfChannel(
  state: ThreadsState,
  serverRef: ServerRef,
  channelId: ServerChannelId
): readonly ServerThread[] {
  return Arr.sort(
    Object.values(state.threadByKey).filter((thread) =>
      isThreadOf(thread, serverRef, channelId)
    ),
    byLatestActivity
  );
}
