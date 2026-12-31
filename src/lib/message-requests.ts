import type { MessageId, MessageRef, TextChannelRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { storeAssetUrls } from "@/lib/assets-store";
import { storeReactions } from "@/lib/reactions-store";
import { request } from "@/lib/runelink-session";

/** Gets a page of messages, and keeps their reactions and the URLs of their
 * attachments. */
export const fetchMessagePage = Effect.fn("Messages.fetchPage")(function* (
  textChannelRef: TextChannelRef,
  cursor: {
    before?: MessageId;
    after?: MessageId;
    around?: MessageId;
    around_time?: string;
  } = {}
) {
  const { data: page } = yield* request({
    type: "messages_get_by_text_channel",
    data: {
      text_channel_ref: textChannelRef,
      ...cursor,
      allow_deferred_asset_urls: true,
    },
  });
  storeAssetUrls(textChannelRef.host, page);
  storeReactions(page.messages);
  return page;
});

/** Gets a message, and keeps its reactions and the URLs of its attachments. */
export const fetchMessage = Effect.fn("Messages.fetchOne")(function* (
  messageRef: MessageRef
) {
  const { data } = yield* request({
    type: "messages_get_by_id",
    data: { message_ref: messageRef, allow_deferred_asset_urls: true },
  });
  const { asset_urls, deferred_asset_urls, ...message } = data;
  storeAssetUrls(messageRef.host, { asset_urls, deferred_asset_urls });
  storeReactions([message]);
  return message;
});
