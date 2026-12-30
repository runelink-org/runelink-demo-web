import { resourceKey, serverRefOf, textChannelRefOf } from "@runelink/sdk";
import * as Atom from "effect/reactivity/Atom";
import { readPositionsAtom } from "@/lib/read-positions-store";
import { serversAtom } from "@/lib/servers-store";
import { threadsAtom } from "@/lib/thread-state";

/** The keys of the servers with unread messages. */
export const unreadServerKeysAtom = Atom.make((get) => {
  const readPositions = get(readPositionsAtom);
  const unread = Object.values(readPositions.summaryByTextChannelKey).filter(
    (summary) => summary.unread_count > 0
  );
  const unreadTextChannelKeys = new Set(
    unread.map((summary) => resourceKey(summary.text_channel_ref))
  );
  // The channels that own unread text channels, or whose threads do
  const unreadChannelKeys = new Set(
    unread.flatMap(({ channel_id, text_channel_ref }) =>
      channel_id === null
        ? []
        : [resourceKey({ host: text_channel_ref.host, id: channel_id })]
    )
  );
  const keys = new Set(
    // Archived threads aren't shown
    Object.values(get(threadsAtom).threadByKey)
      .filter(
        (thread) =>
          thread.archived_at === null &&
          unreadTextChannelKeys.has(resourceKey(textChannelRefOf(thread)))
      )
      .map((thread) => resourceKey(serverRefOf(thread)))
  );
  for (const { server, channels } of Object.values(
    get(serversAtom).serverWithChannelsByKey
  )) {
    const isUnread = channels.some((channel) => {
      // With the posts the user is in, which it rolls up
      if (channel.kind === "forum") {
        return unreadChannelKeys.has(resourceKey(channel));
      }
      return (
        channel.kind === "text" &&
        unreadTextChannelKeys.has(resourceKey(textChannelRefOf(channel)))
      );
    });
    if (isUnread) keys.add(resourceKey(server));
  }
  return keys;
});
