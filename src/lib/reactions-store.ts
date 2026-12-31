import { resourceKey } from "@runelink/sdk";
import type {
  Message,
  MessageId,
  MessageReactions,
  MessageRef,
  ReactionCount,
  ReactionsUpdate,
  ResourceKey,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { sameUserRef } from "@/lib/account-storage";
import { appAtomRegistry, getState, stateAtom } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { compareResourceVersions } from "@/lib/resource-version";
import { request } from "@/lib/runelink-session";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

type KnownReactions = {
  counts: readonly ReactionCount[];
  // Whether the active account reacts with each emoji, as far as known
  own: Readonly<Partial<Record<string, boolean>>>;
  // False until a reply says which emoji the account reacts with, since updates
  // only say what changed
  isOwnComplete: boolean;
  updated_at: string;
};

type ReactionsByKey = Readonly<Record<ResourceKey<MessageId>, KnownReactions>>;

// Reactions to messages, by message key. They change apart from their messages,
// and an update can arrive before the page that has its message does.
export const reactionsAtom = stateAtom<ReactionsByKey>({});

function withReply(
  current: KnownReactions | undefined,
  { counts, own, updated_at }: MessageReactions
): KnownReactions {
  const replied: KnownReactions = {
    counts,
    own: Object.fromEntries(own.map((emoji) => [emoji, true])),
    isOwnComplete: true,
    updated_at,
  };
  if (current === undefined || compareResourceVersions(current, replied) <= 0) {
    return replied;
  }
  return current.isOwnComplete
    ? current
    : {
        ...current,
        own: { ...replied.own, ...current.own },
        isOwnComplete: true,
      };
}

/** Keeps the reactions of messages that a host replied with. */
export function storeReactions(messages: readonly Message[]): void {
  const reacted = messages.filter((message) => message.reactions !== null);
  if (reacted.length === 0) return;
  appAtomRegistry.update(reactionsAtom, (previous) => {
    const next = { ...previous };
    for (const message of reacted) {
      if (message.reactions === null) continue;
      const key = resourceKey(message);
      next[key] = withReply(next[key], message.reactions);
    }
    return next;
  });
}

export function applyReactionsUpdate({
  text_channel_ref: { host },
  messages,
}: ReactionsUpdate): void {
  const account = authAtom.pipe(getState, getActiveAccount);
  appAtomRegistry.update(reactionsAtom, (previous) => {
    const next = { ...previous };
    for (const { message_id, counts, updated_at, changes } of messages) {
      const key = resourceKey({ host, id: message_id });
      const current = next[key];
      if (
        current !== undefined &&
        compareResourceVersions(current, { updated_at }) > 0
      ) {
        continue;
      }
      const own = changes.flatMap(({ user_ref, emoji, reacted }) =>
        sameUserRef(user_ref, account) ? [[emoji, reacted] as const] : []
      );
      next[key] = {
        counts,
        own: { ...current?.own, ...Object.fromEntries(own) },
        isOwnComplete: current?.isOwnComplete ?? false,
        updated_at,
      };
    }
    return next;
  });
}

/** Adds or removes the active account's reaction with an emoji. */
export const setReaction = Effect.fn("Reactions.set")(function* (
  { host, id }: MessageRef,
  emoji: string,
  reacted: boolean
) {
  const { data } = yield* request({
    type: reacted ? "reactions_create" : "reactions_delete",
    data: { message_ref: { host, id }, emoji },
  });
  const key = resourceKey({ host, id });
  appAtomRegistry.update(reactionsAtom, (previous) => ({
    ...previous,
    [key]: withReply(previous[key], data),
  }));
});

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(reactionsAtom, {});
});
