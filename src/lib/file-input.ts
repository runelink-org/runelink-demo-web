import { MAX_ATTACHMENTS } from "@runelink/sdk";
import type { ResourceKey, TextChannelId } from "@runelink/sdk";
import type { ClipboardEvent, DragEvent } from "react";
import { toast } from "sonner";
import {
  getComposer,
  updateComposer,
  updateEdit,
} from "@/lib/message-composer-store";
import { isInsideTarget } from "@/lib/use-context-actions-menu";

/** Files with more added. Shows an error if a message can't have that many. */
export function withFiles<T>(
  files: readonly (T | File)[],
  added: readonly File[]
): readonly (T | File)[] {
  // The same list, since a changed one makes a retry another message
  if (added.length === 0) return files;
  const next = [...files, ...added];
  if (next.length > MAX_ATTACHMENTS) {
    toast.error(`Messages can have at most ${MAX_ATTACHMENTS} attachments`);
    return files;
  }
  return next;
}

/** Attaches files to a channel's draft, unless that would be too many. */
export function attachFiles(
  channelKey: ResourceKey<TextChannelId>,
  added: readonly File[]
): void {
  const { files, sending } = getComposer(channelKey);
  if (sending !== null) return;
  const next = withFiles(files, added);
  updateComposer(channelKey, (state) => ({ ...state, files: next }));
}

/** Attaches files to a channel's open edit, unless that would be too many. */
export function attachFilesToEdit(
  channelKey: ResourceKey<TextChannelId>,
  added: readonly File[]
): void {
  const { editing } = getComposer(channelKey);
  if (editing === null || editing.isSaving) return;
  updateEdit(channelKey, editing.session, {
    attachments: withFiles(editing.attachments, added),
  });
}

/** Handles pasting in a text field, and returns any files that were pasted. */
export function takePastedFiles(event: ClipboardEvent): readonly File[] {
  const { files, types } = event.clipboardData;
  // Copied text may come with an image of it, such as from a spreadsheet
  const isText = types.includes("text/plain") && types.includes("text/html");
  if (isText || files.length === 0) return [];
  event.preventDefault();
  return [...files];
}

/** The files dropped on an element, unless on a dialog opened from it. */
export function droppedFiles(event: DragEvent<HTMLElement>): readonly File[] {
  return isInsideTarget(event) ? [...event.dataTransfer.files] : [];
}

/**
 * Lets the page handle dropped files. Otherwise the browser would leave the app
 * to open them.
 */
export function handleFileDrops(): void {
  for (const type of ["dragover", "drop"] as const) {
    // While capturing, so that elements can stop the event
    window.addEventListener(
      type,
      (event) => {
        if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
      },
      true
    );
  }
}
