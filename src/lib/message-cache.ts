import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import {
  compareResourceVersions,
  compareTimestamps,
} from "./resource-version.ts";
import type { Message } from "@runelink/sdk";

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
  return Arr.sort(byId.values(), creationOrder);
}
