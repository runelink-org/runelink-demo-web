import type { Message, MessageUpdate } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { request } from "@/lib/runelink-session";
import { handleRunelinkUpdate } from "@/lib/runelink-updates";

/** Edits a message and shows the result, without waiting for its update. */
export const updateMessage = Effect.fn("Messages.update")(function* (
  { host, id }: Message,
  messageUpdate: MessageUpdate
) {
  const { data } = yield* request({
    type: "messages_update",
    data: { message_ref: { host, id }, message_update: messageUpdate },
  });
  handleRunelinkUpdate({ type: "message_upserted", data });
  return data;
});
