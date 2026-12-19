import { MessageIdempotencyKeySchema } from "@runelink/sdk";
import type { MessageIdempotencyKey } from "@runelink/sdk";
import * as Schema from "effect/Schema";

const decodeIdempotencyKey = Schema.decodeSync(MessageIdempotencyKeySchema);

/** A new key for sending a message, made in an event handler. */
export function newIdempotencyKey(): MessageIdempotencyKey {
  // @effect-diagnostics-next-line cryptoRandomUUID:off
  return decodeIdempotencyKey(crypto.randomUUID());
}
