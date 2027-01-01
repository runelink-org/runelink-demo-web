import { resourceKey } from "@runelink/sdk";
import type {
  Asset,
  AssetId,
  AssetRef,
  AssetUrl,
  AssetUrls,
  Host,
  Message,
  ResourceKey,
  TextChannelRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  appAtomRegistry,
  getState,
  setState,
  stateAtom,
} from "@/lib/atom-registry";
import { omitRecordKey } from "@/lib/record";
import { requestFailureMessage } from "@/lib/request-failure";
import {
  bindStoreToActiveAccount,
  bindStoreToSocket,
} from "@/lib/runelink-store-utils";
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

// Why a host refused a file, if that is something people can act on
const decodeUploadRefusal = Schema.decodeUnknownOption(
  Schema.Struct({
    code: Schema.Literals(["bad_request", "conflict"]),
    error: Schema.String,
  })
);

interface StoredUrl {
  url: string;
  // When it stops working for new requests, in milliseconds since the epoch
  expiresAt: number;
}

type AssetUrlsByKey = Record<ResourceKey<AssetId>, StoredUrl | null>;

// URLs of attachments, by asset key, or null for assets that were deleted. They
// stop working for new requests after a day, but the browser still has
// the images that it loaded from them.
export const assetUrlsAtom = stateAtom<AssetUrlsByKey>({});

interface ImageSize {
  width: number;
  height: number;
}

// Sizes of the images that have loaded, by asset key, since hosts don't send
// them yet (runelink-org/runelink#262)
export const imageSizesAtom = stateAtom<
  Record<ResourceKey<AssetId>, ImageSize>
>({});

// Assets whose URLs the host said it will send
const promisedUrls = new Set<ResourceKey<AssetId>>();

// How long to wait for promised URLs before requesting them
const PROMISED_URL_WAIT = "5 seconds";

// Requests with a URL that expires sooner may arrive too late
const MIN_URL_LIFETIME_MS = 10_000;

// How long every new URL is used for at least
const MIN_NEW_URL_LIFETIME_MS = 60_000;

/** The URL to show an image with, null if it was deleted, or undefined if a new
 * one is needed. */
export function usableUrl(
  urls: AssetUrlsByKey,
  assetRef: AssetRef
): string | null | undefined {
  const stored = urls[resourceKey(assetRef)];
  if (stored == null) return stored;
  return stored.expiresAt - Date.now() > MIN_URL_LIFETIME_MS
    ? stored.url
    : undefined;
}

function toStored({ url, expires_at }: AssetUrl): StoredUrl {
  // Later if this device's clock is so far ahead that a new URL looks expired
  const soonest = Date.now() + MIN_NEW_URL_LIFETIME_MS;
  return { url, expiresAt: Math.max(Date.parse(expires_at), soonest) };
}

/** Keeps the URLs that a host sent with messages, or says it will send. */
export function storeAssetUrls(
  host: Host,
  { asset_urls, deferred_asset_urls }: AssetUrls
): void {
  const known = getState(assetUrlsAtom);
  for (const id of deferred_asset_urls) {
    // It may have come before the promise
    if (usableUrl(known, { host, id }) === undefined) {
      promisedUrls.add(resourceKey({ host, id }));
    }
  }
  if (asset_urls.length === 0) return;
  setState(assetUrlsAtom, (previous) => {
    const urls = { ...previous };
    for (const url of asset_urls) {
      const assetRef = { host, id: url.asset_id };
      const key = resourceKey(assetRef);
      promisedUrls.delete(key);
      // Changing it would load the image again
      if (usableUrl(urls, assetRef) == null) urls[key] = toStored(url);
    }
    return urls;
  });
}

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
        reason:
          error._tag === "RunelinkNotFoundError"
            ? "The channel or upload doesn't exist, or you don't have access to it."
            : requestFailureMessage(error),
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
    const unknown = fail("The host couldn't store it. Try again later.");
    const body: unknown = yield* Effect.tryPromise({
      try: () => response.json(),
      catch: () => unknown,
    });
    return yield* decodeUploadRefusal(body).pipe(
      Option.match({
        onNone: () => unknown,
        onSome: ({ error }) => fail(error),
      })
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
  assetIds: readonly AssetId[],
  { download }: { download: boolean }
) {
  const { data } = yield* request({
    type: "assets_get_urls",
    data: { host, asset_ids: assetIds, download },
  });
  return new Map(data.map((url) => [url.asset_id, toStored(url)]));
});

/** Gets a new URL to open or download an asset with, or null if it was
 * deleted. */
export const fetchAssetUrl = Effect.fn("Assets.fetchUrl")(function* (
  { host, id }: AssetRef,
  options: { download: boolean }
) {
  const urls = yield* fetchAssetUrls(host, [id], options);
  return urls.get(id)?.url ?? null;
});

/** Gets the URLs to show images with, for those that have none that works. */
export const loadAssetUrls = Effect.fn("Assets.loadUrls")(function* (
  host: Host,
  assetIds: readonly AssetId[]
) {
  const keys = assetIds.map((id) => resourceKey({ host, id }));
  if (keys.some((key) => promisedUrls.has(key))) {
    // Callers start this again once URLs arrive, which ends the wait
    yield* Effect.sleep(PROMISED_URL_WAIT);
    for (const key of keys) promisedUrls.delete(key);
  }
  const known = getState(assetUrlsAtom);
  const missing = assetIds.filter(
    (id) => usableUrl(known, { host, id }) === undefined
  );
  if (missing.length === 0) return;
  const urls = yield* fetchAssetUrls(host, missing, { download: false });
  setState(assetUrlsAtom, (previous) => ({
    ...previous,
    ...Object.fromEntries(
      missing
        // Unless the host sent one in the meantime
        .filter((id) => usableUrl(previous, { host, id }) === undefined)
        .map((id) => [resourceKey({ host, id }), urls.get(id) ?? null])
    ),
  }));
});

/** Forgets a URL that stopped working, so that a new one is fetched. */
export function forgetAssetUrl(assetRef: AssetRef, url: string): void {
  const key = resourceKey(assetRef);
  appAtomRegistry.update(assetUrlsAtom, (urls) => {
    // Not a newer one
    if (urls[key]?.url !== url) return urls;
    return omitRecordKey(urls, key);
  });
}

/** Keeps an image's URL from now on, since the browser has the image. */
export function keepAssetUrl(assetRef: AssetRef, url: string): void {
  const key = resourceKey(assetRef);
  appAtomRegistry.update(assetUrlsAtom, (urls) =>
    // Not a newer one
    urls[key]?.url === url
      ? { ...urls, [key]: { url, expiresAt: Infinity } }
      : urls
  );
}

/** Keeps the size of an image that loaded, which never changes. */
export function keepImageSize(assetRef: AssetRef, size: ImageSize): void {
  const key = resourceKey(assetRef);
  appAtomRegistry.update(imageSizesAtom, (sizes) =>
    sizes[key] === undefined ? { ...sizes, [key]: size } : sizes
  );
}

// Hosts only send them to the socket that they promised them to
bindStoreToSocket(() => {
  promisedUrls.clear();
});

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(assetUrlsAtom, {});
  appAtomRegistry.set(imageSizesAtom, {});
});
