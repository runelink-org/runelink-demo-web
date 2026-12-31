import { resourceKey } from "@runelink/sdk";
import type {
  Asset,
  AssetId,
  AssetRef,
  Host,
  Message,
  ResourceKey,
  TextChannelRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  appAtomRegistry,
  getState,
  setState,
  stateAtom,
} from "@/lib/atom-registry";
import { omitRecordKey } from "@/lib/record";
import { requestFailureMessage } from "@/lib/request-failure";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";
import { request } from "@/lib/runelink-session";
import type { RequestFailure } from "@/lib/runelink-session";

const UPLOAD_CONCURRENCY = 3;

// Formats that every browser can show
const IMAGE_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/** Whether an asset is shown as an image, rather than by its name. */
export function isImage(asset: Asset): boolean {
  return IMAGE_TYPES.has(asset.content_type);
}

export class FileUploadError extends Schema.TaggedError<FileUploadError>()(
  "FileUploadError",
  {
    fileName: Schema.String,
    // Why, for people
    reason: Schema.String,
  }
) {}

// The URLs that images were loaded from, by asset key, or null for assets that
// were deleted. They stop working for new requests after a few minutes, but the
// browser may still have the image.
export const assetUrlsAtom = stateAtom<
  Record<ResourceKey<AssetId>, string | null>
>({});

const deleteUpload = Effect.fn("Assets.deleteUpload")(function* (
  assetRef: AssetRef
) {
  yield* request({ type: "assets_delete", data: { asset_ref: assetRef } }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("Failed to delete an upload", error)
    )
  );
});

// Deletes the upload when the scope closes, unless it is attached by then
const uploadFile = Effect.fn("Assets.upload")(function* (
  { host, id }: TextChannelRef,
  file: File,
  attached: ReadonlySet<AssetId>
) {
  const fail = (reason: string) =>
    new FileUploadError({ fileName: file.name, reason });
  const failRequest = Effect.mapError(
    (error: RequestFailure) =>
      new FileUploadError({
        fileName: file.name,
        reason: requestFailureMessage(error),
      })
  );
  const { data: upload } = yield* Effect.acquireRelease(
    request({
      type: "assets_create",
      data: {
        text_channel_ref: { host, id },
        new_asset: {
          name: file.name,
          content_type:
            file.type === "" ? "application/octet-stream" : file.type,
          size: file.size,
        },
      },
    }).pipe(failRequest),
    // In the background, since it waits for a lost connection
    ({ data: { asset } }) =>
      attached.has(asset.id)
        ? Effect.void
        : Effect.forkDetach(deleteUpload({ host, id: asset.id }))
  );
  const response = yield* Effect.tryPromise({
    try: (signal) =>
      // The browser streams the file from the disk
      // @effect-diagnostics-next-line globalFetchInEffect:off
      fetch(upload.url, {
        method: "PUT",
        body: file,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal,
      }),
    catch: () => fail("Check your connection and that the file still exists."),
  });
  if (!response.ok) {
    return yield* fail(
      response.status === 400
        ? "It is damaged, or it changed during the upload."
        : "The host couldn't store it. Try again later."
    );
  }
  const assetId = upload.asset.id;
  yield* request({
    type: "assets_complete",
    data: { asset_ref: { host, id: assetId } },
  }).pipe(failRequest);
  return assetId;
});

/**
 * Uploads files to the text channel of a message, then sends or edits it with
 * their IDs. Uploads that the sent message doesn't have are deleted. That
 * is all of them if it failed, or if this was a retry and the message was sent
 * before. Hosts refuse to delete attached files, so this is safe even if only
 * the reply was lost.
 */
export const sendWithFiles = Effect.fn("Assets.sendWithFiles")(function* <
  M extends Message | null,
  E,
  R,
>(
  textChannelRef: TextChannelRef,
  files: readonly File[],
  send: (attachments: readonly AssetId[]) => Effect.Effect<M, E, R>
) {
  const attached = new Set<AssetId>();
  const assetIds = yield* Effect.forEach(
    files,
    (file) => uploadFile(textChannelRef, file, attached),
    { concurrency: UPLOAD_CONCURRENCY }
  );
  const message = yield* send(assetIds);
  for (const { id } of message?.attachments ?? []) attached.add(id);
  return message;
}, Effect.scoped);

const fetchAssetUrls = Effect.fn("Assets.fetchUrls")(function* (
  host: Host,
  assetIds: readonly AssetId[]
) {
  const { data } = yield* request({
    type: "assets_get_urls",
    data: { host, asset_ids: assetIds },
  });
  return new Map(data.map(({ asset_id, url }) => [asset_id, url]));
});

/** Gets a new URL to download an asset, or null if it was deleted. */
export const fetchAssetUrl = Effect.fn("Assets.fetchUrl")(function* ({
  host,
  id,
}: AssetRef) {
  const urls = yield* fetchAssetUrls(host, [id]);
  return urls.get(id) ?? null;
});

/** Gets the URLs to show images with, for those that have none yet. */
export const loadAssetUrls = Effect.fn("Assets.loadUrls")(function* (
  host: Host,
  assetIds: readonly AssetId[]
) {
  const known = getState(assetUrlsAtom);
  const missing = assetIds.filter(
    (id) => known[resourceKey({ host, id })] === undefined
  );
  if (missing.length === 0) return;
  const urls = yield* fetchAssetUrls(host, missing);
  setState(assetUrlsAtom, (previous) => ({
    ...previous,
    ...Object.fromEntries(
      missing.map((id) => [resourceKey({ host, id }), urls.get(id) ?? null])
    ),
  }));
});

/** Forgets a URL that stopped working, so that a new one is fetched. */
export function forgetAssetUrl(assetRef: AssetRef, url: string): void {
  const key = resourceKey(assetRef);
  appAtomRegistry.update(assetUrlsAtom, (urls) =>
    // Not a newer one
    urls[key] === url ? omitRecordKey(urls, key) : urls
  );
}

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(assetUrlsAtom, {});
});
