import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import {
  compareResourceVersions,
  compareTimestamps,
} from "./resource-version.ts";
import type { Message, MessageId, MessageReplyPreview } from "@runelink/sdk";

/** Orders messages as their host does: by creation, then by ID. */
export const creationOrder = Order.make<Message>((left, right) => {
  const difference = compareTimestamps(left.created_at, right.created_at);
  // An unparseable date falls back to the ID order.
  if (difference !== 0 && !Number.isNaN(difference)) {
    return Order.Number(difference, 0);
  }
  return Order.String(left.id, right.id);
});

// Deletion is terminal. Late create replies, events, or history fetches must
// never restore text after this client has received its deletion tombstone.
export function mergeMessages(
  current: readonly Message[],
  incoming: readonly Message[]
): Message[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    const previous = byId.get(message.id);
    if (previous && previous.deleted_at !== null) continue;
    if (
      previous &&
      message.deleted_at === null &&
      compareResourceVersions(previous, message) > 0
    ) {
      continue;
    }
    byId.set(message.id, message);
  }
  // Replies show their originals as loaded, whichever arrives first. Once
  // any copy shows an original deleted, it stays deleted, so that a page read
  // before the deletion can't bring its text back.
  const arrived = new Set(
    incoming.flatMap((message) =>
      byId.get(message.id) === message ? [message.id] : []
    )
  );
  // The originals that any copy of any reply shows deleted
  const deletedPreviews = new Map<MessageId, MessageReplyPreview>();
  for (const reply of [...current, ...incoming]) {
    if (reply.reply_to !== null && reply.reply_preview?.deleted_at != null) {
      deletedPreviews.set(reply.reply_to, reply.reply_preview);
    }
  }
  for (const reply of byId.values()) {
    if (reply.reply_to === null) continue;
    const original = byId.get(reply.reply_to);
    let preview = reply.reply_preview;
    if (
      original !== undefined &&
      (arrived.has(reply.id) || arrived.has(original.id))
    ) {
      preview = replyPreview(original);
      // The host knows of an author's deletion that the original loaded
      // before.
      if (arrived.has(reply.id) && reply.reply_preview?.author === null) {
        preview = { ...preview, author: null };
      }
    }
    const deleted = deletedPreviews.get(reply.reply_to);
    if (preview?.deleted_at == null && deleted !== undefined) {
      preview = deleted;
    }
    if (preview !== null && !samePreview(reply.reply_preview, preview)) {
      byId.set(reply.id, { ...reply, reply_preview: preview });
    }
  }
  return Arr.sort(byId.values(), creationOrder);
}

export function replyPreview(original: Message): MessageReplyPreview {
  const { author, profile, body, deleted_at } = original;
  return deleted_at === null
    ? { author, profile, body, deleted_at }
    : { author, profile, body: null, deleted_at };
}

function samePreview(
  current: MessageReplyPreview | null,
  next: MessageReplyPreview
): boolean {
  return (
    current !== null &&
    current.body === next.body &&
    current.deleted_at === next.deleted_at &&
    current.author?.name === next.author?.name &&
    current.author?.host === next.author?.host &&
    current.profile?.id === next.profile?.id
  );
}
