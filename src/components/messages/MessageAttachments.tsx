import { useAtomValue } from "@effect/atom-react";
import type { Asset, AssetRef, Host } from "@runelink/sdk";
import { resourceKey } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { Download, FileIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  assetUrlsAtom,
  fetchAssetUrl,
  forgetAssetUrl,
  imageSizesAtom,
  isImage,
  keepAssetUrl,
  keepImageSize,
  loadAssetUrls,
  usableUrl,
} from "@/lib/assets-store";
import { formatSize } from "@/lib/format-size";
import { runOrToast } from "@/lib/toast-failure";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import { cn } from "@/lib/utils";

// Files that browsers can't show are downloaded either way
function openAsset(
  assetRef: AssetRef,
  { download }: { download: boolean }
): void {
  runOrToast(
    `Couldn't ${download ? "download" : "open"} the file`,
    fetchAssetUrl(assetRef, { download }).pipe(
      Effect.tap((url) =>
        Effect.sync(() => {
          if (url === null) {
            toast.error("The file was deleted");
            return;
          }
          const link = document.createElement("a");
          link.href = url;
          // Must not replace the app. It closes at once if the file is saved.
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.click();
        })
      )
    )
  );
}

function DownloadButton({
  assetRef,
  name,
  className,
}: {
  assetRef: AssetRef;
  name: string;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className={className}
      aria-label={`Download ${name}`}
      onClick={() => {
        openAsset(assetRef, { download: true });
      }}
    >
      <Download />
    </Button>
  );
}

function FileAttachment({ host, asset }: { host: Host; asset: Asset }) {
  const assetRef = { host, id: asset.id };
  return (
    <div className="flex max-w-sm min-w-0 items-center rounded-xl border border-border/70 bg-background/60 pr-2 text-sm">
      <button
        type="button"
        className="flex min-w-0 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Open ${asset.name}`}
        onClick={() => {
          openAsset(assetRef, { download: false });
        }}
      >
        <FileIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0">
          <span className="block truncate font-medium text-foreground">
            {asset.name}
          </span>
          <span className="block text-xs text-muted-foreground">
            {formatSize(asset.size)}
          </span>
        </span>
      </button>
      <DownloadButton
        assetRef={assetRef}
        name={asset.name}
        className="text-muted-foreground"
      />
    </div>
  );
}

// An only image takes the most height it could until its size is known. The
// messages pane keeps the reader in place when that changes.
function ImageAttachment({
  host,
  asset,
  isAlone,
  canLoad,
}: {
  host: Host;
  asset: Asset;
  isAlone: boolean;
  canLoad: boolean;
}) {
  const assetRef = { host, id: asset.id };
  // Undefined until it has loaded
  const url = useAtomValue(assetUrlsAtom, (urls) => usableUrl(urls, assetRef));
  // Several are all shown at the same size
  const size = useAtomValue(imageSizesAtom, (sizes) =>
    isAlone ? sizes[resourceKey(assetRef)] : undefined
  );
  // Since it last loaded. The first may be because its URL expired.
  const [failures, setFailures] = useState(0);

  // Such as if it was deleted or isn't the image it claims to be
  if (url === null || failures > 1 || (url === undefined && !canLoad)) {
    return <FileAttachment host={host} asset={asset} />;
  }
  const image = (className: string) => (
    <img
      src={url}
      alt={asset.name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={className}
      onLoad={({ currentTarget }) => {
        setFailures(0);
        keepImageSize(assetRef, {
          width: currentTarget.naturalWidth,
          height: currentTarget.naturalHeight,
        });
        if (url !== undefined) keepAssetUrl(assetRef, url);
      }}
      onError={() => {
        if (url === undefined) return;
        setFailures(failures + 1);
        forgetAssetUrl(assetRef, url);
      }}
    />
  );
  return (
    <div
      className={cn(
        // Two fit in a row, with the gap, on the narrowest screens
        !isAlone &&
          "aspect-square w-[calc(50%-0.25rem)] max-w-40 rounded-xl bg-muted",
        isAlone && size === undefined && "h-64 w-full"
      )}
      style={
        size && {
          aspectRatio: size.width / size.height,
          // At most as high as `h-64`
          width: `min(100%, ${size.width}px, 16rem * ${size.width / size.height})`,
        }
      }
    >
      <Dialog>
        {url === undefined ? null : (
          <DialogTrigger
            className={cn(
              "block max-w-full cursor-pointer overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              !isAlone && "size-full"
            )}
            aria-label={`Open ${asset.name}`}
          >
            {image(isAlone ? "max-h-64 max-w-full" : "size-full object-cover")}
          </DialogTrigger>
        )}
        <DialogContent className="w-max min-w-40 sm:max-w-[calc(100%-2rem)]">
          <DialogTitle className="w-0 min-w-full truncate pr-16 leading-normal">
            {asset.name}
          </DialogTitle>
          <DownloadButton
            assetRef={assetRef}
            name={asset.name}
            className="absolute top-2 right-10"
          />
          {image(
            "mx-auto max-h-[calc(100dvh-8rem)] max-w-full rounded-lg object-contain"
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A message's attachments, with previews of images. */
export function MessageAttachments({
  host,
  attachments,
}: {
  host: Host;
  attachments: readonly Asset[];
}) {
  const images = attachments.filter(isImage);
  const files = attachments.filter((asset) => !isImage(asset));
  const missingUrls = useAtomValue(assetUrlsAtom, (urls) =>
    images
      .filter(({ id }) => usableUrl(urls, { host, id }) === undefined)
      .map(({ id }) => id)
      .join(",")
  );
  const error = useLoadWhileConnected(
    () =>
      loadAssetUrls(
        host,
        images.map(({ id }) => id)
      ),
    missingUrls
  );
  return (
    <div className="mt-1.5 space-y-2">
      {images.length === 0 ? null : (
        <div className="flex flex-wrap items-start gap-2">
          {images.map((asset) => (
            <ImageAttachment
              key={asset.id}
              host={host}
              asset={asset}
              isAlone={images.length === 1}
              canLoad={error === null}
            />
          ))}
        </div>
      )}
      {files.length === 0 ? null : (
        <div className="flex flex-wrap gap-2">
          {files.map((asset) => (
            <FileAttachment key={asset.id} host={host} asset={asset} />
          ))}
        </div>
      )}
    </div>
  );
}
