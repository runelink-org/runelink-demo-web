import type { Asset } from "@runelink/sdk";
import { FileIcon, LoaderCircle, Paperclip, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";
import { Button } from "@/components/ui/button";
import { formatSize } from "@/lib/format-size";
import { cn } from "@/lib/utils";

/** Chooses files to attach to a message. Ctrl+U or Cmd+U does too, while the
 * focus is in its form, or anywhere outside of dialogs if it's the default. */
export function AttachFilesButton({
  className,
  disabled,
  isDefault = false,
  onAttach,
}: {
  className?: string;
  disabled: boolean;
  isDefault?: boolean;
  onAttach: (files: readonly File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const input = inputRef.current;
    const focused = document.activeElement;
    if (
      event.key.toLowerCase() !== "u" ||
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      event.shiftKey ||
      event.defaultPrevented ||
      !input?.form ||
      !(isDefault || input.form.contains(focused))
    ) {
      return;
    }
    // Otherwise browsers show the source of the page
    event.preventDefault();
    if (disabled || focused?.closest("[role=dialog], [role=alertdialog]")) {
      return;
    }
    // First, since closing the file picker returns the focus to it
    input.form.querySelector("textarea")?.focus();
    input.click();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      handleKeyDown(event);
    };
    // The default goes last, so that a form with the focus comes first
    const options = { capture: !isDefault };
    window.addEventListener("keydown", listener, options);
    return () => {
      window.removeEventListener("keydown", listener, options);
    };
  }, [isDefault]);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const input = event.currentTarget;
          onAttach([...(input.files ?? [])]);
          // So that choosing the same file again is a change
          input.value = "";
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={cn("size-9 rounded-full text-muted-foreground", className)}
        disabled={disabled}
        aria-label="Attach files"
        onClick={() => inputRef.current?.click()}
      >
        <Paperclip className="size-4" />
      </Button>
    </>
  );
}

/** The files that a message being written will be sent with, or that an edited
 * one will have. */
export function AttachedFiles({
  className,
  files,
  isUploading,
  onRemove,
}: {
  className?: string;
  files: readonly (Asset | File)[];
  isUploading: boolean;
  onRemove: (index: number) => void;
}) {
  if (files.length === 0) return null;
  return (
    <ul
      className={cn("flex max-h-28 flex-wrap gap-2 overflow-y-auto", className)}
      aria-label="Attached files"
      aria-busy={isUploading}
    >
      {files.map((file, index) => {
        const isNew = file instanceof File;
        const StatusIcon = isUploading && isNew ? LoaderCircle : FileIcon;
        return (
          <li
            // Files have no IDs, and the same one can be attached twice
            key={isNew ? `${index}:${file.name}` : file.id}
            className="flex max-w-64 min-w-0 items-center gap-2 rounded-xl border border-border/70 bg-background py-1 pr-1 pl-3 text-xs"
          >
            <StatusIcon
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground",
                isUploading && isNew && "animate-spin"
              )}
            />
            <span className="truncate font-medium">{file.name}</span>
            <span className="shrink-0 text-muted-foreground">
              {formatSize(file.size)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-6 shrink-0"
              disabled={isUploading}
              aria-label={`Remove ${file.name}`}
              onClick={() => {
                onRemove(index);
              }}
            >
              <X className="size-3.5" />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
