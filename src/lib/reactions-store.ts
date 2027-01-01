import { resourceKey } from "@runelink/sdk";
import type {
  Message,
  MessageId,
  MessageReactions,
  MessageRef,
  ReactionChange,
  ReactionCount,
  ReactionsUpdate,
  ResourceKey,
  UserRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { sameUserRef } from "@/lib/account-storage";
import { appAtomRegistry, getState, stateAtom } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { compareTimestamps } from "@/lib/resource-version";
import { request } from "@/lib/runelink-session";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";
import { cacheUsers } from "@/lib/users-store";

// By emoji
type OwnReactions = Partial<
  Record<string, { reacted: boolean; updated_at: string }>
>;

type KnownReactions = {
  counts: readonly ReactionCount[];
  updated_at: string;
  // Whether the active account reacts with an emoji. Known apart from the
  // counts, since updates only say what changed and can arrive out of order.
  own: Readonly<OwnReactions>;
  // The time of the latest reply that had all of the account's own, or null
  // without one
  own_replied_at: string | null;
};

type ReactionsByKey = Readonly<Record<ResourceKey<MessageId>, KnownReactions>>;

// Reactions to messages, by message key. An update can arrive before the page
// that has its message does.
export const reactionsAtom = stateAtom<ReactionsByKey>({});

export function reactionLabel(emoji: string, count: number): string {
  return `${emoji}, ${count} ${count === 1 ? "reaction" : "reactions"}`;
}

function isLater(left: string, right: string): boolean {
  return compareTimestamps(left, right) > 0;
}

function withReply(
  current: KnownReactions | undefined,
  { counts, own: replied, updated_at }: MessageReactions
): KnownReactions {
  if (
    current !== undefined &&
    current.own_replied_at !== null &&
    isLater(current.own_replied_at, updated_at)
  ) {
    return current;
  }
  const own: OwnReactions = {};
  for (const emoji of replied) own[emoji] = { reacted: true, updated_at };
  for (const [emoji, change] of Object.entries(current?.own ?? {})) {
    if (change !== undefined && isLater(change.updated_at, updated_at)) {
      own[emoji] = change;
    }
  }
  const newest =
    current !== undefined && isLater(current.updated_at, updated_at)
      ? current
      : { counts, updated_at };
  return {
    counts: newest.counts,
    updated_at: newest.updated_at,
    own,
    own_replied_at: updated_at,
  };
}

function withUpdate(
  current: KnownReactions | undefined,
  { counts, updated_at }: Pick<MessageReactions, "counts" | "updated_at">,
  ownChanges: readonly ReactionChange[]
): KnownReactions {
  const repliedAt = current?.own_replied_at ?? null;
  const own: OwnReactions = { ...current?.own };
  for (const { emoji, reacted } of ownChanges) {
    const knownAt = own[emoji]?.updated_at ?? repliedAt;
    if (knownAt === null || isLater(updated_at, knownAt)) {
      own[emoji] = { reacted, updated_at };
    }
  }
  if (current !== undefined && isLater(current.updated_at, updated_at)) {
    return { ...current, own };
  }
  // Taking one back may have been missed, such as while disconnected
  const used = new Set(counts.map(({ emoji }) => emoji));
  for (const emoji of Object.keys(own)) {
    if (!used.has(emoji)) own[emoji] = { reacted: false, updated_at };
  }
  return { counts, updated_at, own, own_replied_at: repliedAt };
}

/** Keeps the reactions of messages that a host replied with. */
export function storeReactions(
  messages: readonly Pick<Message, "host" | "id" | "reactions">[]
): void {
  if (messages.every((message) => message.reactions === null)) return;
  appAtomRegistry.update(reactionsAtom, (previous) => {
    const next = { ...previous };
    for (const message of messages) {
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
    for (const { message_id, changes, ...reactions } of messages) {
      const key = resourceKey({ host, id: message_id });
      next[key] = withUpdate(
        next[key],
        reactions,
        changes.filter(({ user_ref }) => sameUserRef(user_ref, account))
      );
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
    type: "reactions_set",
    data: { message_ref: { host, id }, emoji, reacted },
  });
  storeReactions([{ host, id, reactions: data }]);
});

/** Gets a page of the users who reacted to a message with an emoji. */
export const fetchReactionUsers = Effect.fn("Reactions.fetchUsers")(function* (
  { host, id }: MessageRef,
  emoji: string,
  after: UserRef | null
) {
  const { data } = yield* request({
    type: "reactions_get_users",
    data: { message_ref: { host, id }, emoji, after },
  });
  cacheUsers(data.users);
  return data;
});

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(reactionsAtom, {});
});
