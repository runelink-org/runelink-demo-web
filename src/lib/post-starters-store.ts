import { resourceKey } from "@runelink/sdk";
import type {
  Message,
  MessageId,
  MessageRef,
  ResourceKey,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { appAtomRegistry, stateAtom } from "@/lib/atom-registry";
import { mergeMessages } from "@/lib/message-cache";
import { request } from "@/lib/runelink-session";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

// The starter messages of posts, since a forum's own messages aren't loaded as
// a text channel's are
export const postStartersAtom = stateAtom<
  Record<ResourceKey<MessageId>, Message>
>({});

/** Stores a post's starter, unless a newer copy is loaded. */
export function storePostStarter(message: Message): void {
  const key = resourceKey(message);
  appAtomRegistry.update(postStartersAtom, (starters) => {
    const current = starters[key];
    const [newest = message] = mergeMessages(
      current === undefined ? [] : [current],
      [message]
    );
    return { ...starters, [key]: newest };
  });
}

/** Loads a post's starter. The post shows its preview until then. */
export const fetchPostStarter = Effect.fn("PostStarters.fetch")(function* (
  messageRef: MessageRef
) {
  const reply = yield* request({
    type: "messages_get_by_id",
    data: { message_ref: messageRef },
  });
  storePostStarter(reply.data);
});

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(postStartersAtom, {});
});
