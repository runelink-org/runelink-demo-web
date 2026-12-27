import { restoreTextareaSelection } from "@/lib/textarea-selection";
import type {
  ActiveMessage,
  Host,
  ResourceKey,
  TextChannelId,
} from "@runelink/sdk";
import { useCallback, useRef } from "react";
import { AttachedFiles, AttachFilesButton } from "./AttachedFiles";
import { MessageAttachments } from "./MessageAttachments";
import { isImage } from "@/lib/assets-store";
import { droppedFiles, takePastedFiles } from "@/lib/file-input";
import { getComposer, updateComposer } from "@/lib/message-composer-store";
import { useMessageEditor } from "@/lib/use-message-editor";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** Edits a message in its place in the list. With touch input, the composer
 * edits it instead. */
export function InlineMessageEditor({
  host,
  channelKey,
  onCancel,
  onDelete,
}: {
  host: Host;
  channelKey: ResourceKey<TextChannelId>;
  onCancel: () => void;
  onDelete: (message: ActiveMessage) => void;
}) {
  const editor = useMessageEditor({ channelKey, onCancel, onDelete });
  const session = editor?.session;
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const restoreInput = useCallback(
    (input: HTMLTextAreaElement | null) => {
      inputRef.current = input;
      if (!input) return;
      const saved = getComposer(channelKey);
      if (saved.editing?.session !== session) return;
      restoreTextareaSelection(input, saved.editing?.selection ?? null);
      if (saved.focusedInput === "edit") input.focus({ preventScroll: true });
    },
    [channelKey, session]
  );

  if (editor === null) return null;
  // The list above the input names the other files
  const images = editor.attachments.flatMap((file) =>
    file instanceof File || !isImage(file) ? [] : [file]
  );

  return (
    <div
      onDrop={(event) => {
        // Not also to the draft below the messages
        event.stopPropagation();
        editor.handleAttach(droppedFiles(event));
        inputRef.current?.focus();
      }}
    >
      <form className="mt-1 space-y-1.5 pb-1" onSubmit={editor.handleSubmit}>
        <AttachedFiles
          files={editor.attachments}
          isUploading={editor.isSaving}
          onRemove={(index) => {
            editor.handleRemoveAttachment(index);
            inputRef.current?.focus();
          }}
        />
        <Textarea
          ref={restoreInput}
          aria-label="Edit message"
          value={editor.body}
          rows={1}
          disabled={editor.isSaving}
          className="min-h-0 max-h-80 resize-none bg-background px-3 py-3 leading-6 focus-visible:border-input focus-visible:ring-0 disabled:bg-background dark:bg-background dark:disabled:bg-background"
          onFocus={() => {
            updateComposer(channelKey, (state) =>
              state.editing?.session !== session ||
              state.focusedInput === "edit"
                ? state
                : { ...state, focusedInput: "edit" }
            );
          }}
          onChange={(event) => {
            editor.updateBody(event.currentTarget);
          }}
          onSelect={(event) => {
            editor.updateBody(event.currentTarget);
          }}
          onPaste={(event) => {
            editor.handleAttach(takePastedFiles(event));
          }}
          onContextMenu={(event) => {
            event.stopPropagation();
          }}
          onTouchStart={(event) => {
            event.stopPropagation();
          }}
          onKeyDown={editor.handleKeyDown}
        />
        {editor.error === null ? null : (
          <p role="alert" className="text-xs text-destructive">
            {editor.error}
          </p>
        )}
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <span>escape to</span>
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-xs"
            disabled={editor.isSaving}
            onClick={editor.handleCancel}
          >
            cancel
          </Button>
          <span aria-hidden="true">•</span>
          <span>enter to</span>
          <Button
            type="submit"
            variant="link"
            className="h-auto p-0 text-xs"
            disabled={editor.isSaving}
          >
            {editor.isSaving ? "saving..." : "save"}
          </Button>
          <AttachFilesButton
            className="ml-auto size-7"
            disabled={editor.isSaving}
            onAttach={(added) => {
              editor.handleAttach(added);
              inputRef.current?.focus();
            }}
          />
        </div>
      </form>
      {images.length === 0 ? null : (
        <MessageAttachments host={host} attachments={images} />
      )}
    </div>
  );
}
