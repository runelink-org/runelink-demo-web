import { resourceKey } from "@runelink/sdk";
import type {
  Document,
  DocumentUpdate,
  ResourceKey,
  ServerChannelId,
  ServerChannelRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { appAtomRegistry, setState, stateAtom } from "@/lib/atom-registry";
import { omitRecordKeys } from "@/lib/record";
import { newestResource } from "@/lib/resource-version";
import { request } from "@/lib/runelink-session";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

// The documents opened or prefetched so far, which show at once when opened.
// They are still fetched each time, since hosts can miss changes on a peer
// host.
export const documentsAtom = stateAtom<
  Record<ResourceKey<ServerChannelId>, Document | undefined>
>({});

function storeDocument(channelRef: ServerChannelRef, document: Document): void {
  const key = resourceKey(channelRef);
  setState(documentsAtom, (documents) => ({
    [key]: newestResource(document, documents[key]),
  }));
}

/** Fetches a document, forgetting it if its host no longer shows it. */
export const fetchDocument = Effect.fn("Documents.fetch")(function* (
  channelRef: ServerChannelRef
) {
  const reply = yield* request({
    type: "channels_get_document",
    data: { channel_ref: channelRef },
  }).pipe(
    Effect.tapErrorTag(
      ["RunelinkForbiddenError", "RunelinkNotFoundError"],
      () =>
        Effect.sync(() => {
          removeDocuments([resourceKey(channelRef)]);
        })
    )
  );
  storeDocument(channelRef, reply.data);
});

/** Saves a document's text. On a conflict, it fails after fetching the latest. */
export const saveDocument = Effect.fn("Documents.save")(function* (
  channelRef: ServerChannelRef,
  documentUpdate: DocumentUpdate
) {
  const reply = yield* request({
    type: "channels_update_document",
    data: { channel_ref: channelRef, document_update: documentUpdate },
  }).pipe(
    Effect.tapErrorTag("RunelinkConflictError", () =>
      Effect.ignore(fetchDocument(channelRef))
    )
  );
  storeDocument(channelRef, reply.data);
});

/** Removes the documents of channels that are gone. */
export function removeDocuments(
  channelKeys: readonly ResourceKey<ServerChannelId>[]
): void {
  appAtomRegistry.update(documentsAtom, (documents) =>
    omitRecordKeys(documents, channelKeys)
  );
}

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(documentsAtom, {});
});
