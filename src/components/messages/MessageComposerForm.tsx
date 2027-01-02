import { resourceKey } from "@runelink/sdk";
import type { ActiveMessage, TextChannelRef } from "@runelink/sdk";
import { useLayoutEffect } from "react";
import type { KeyboardEvent, RefObject, SubmitEvent } from "react";
import { useAtomValue } from "@effect/atom-react";
import { SendHorizonal } from "lucide-react";
import { AttachedFiles, AttachFilesButton } from "./AttachedFiles";
import { ComposerNotice } from "./ComposerNotice";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { attachFiles, takePastedFiles } from "@/lib/file-input";
import {
  EMPTY_COMPOSER,
  getComposer,
  messageComposerAtom,
  updateComposer,
  updateDraft,
} from "@/lib/message-composer-store";
import {
  readTextareaSelection,
  restoreTextareaSelection,
} from "@/lib/textarea-selection";
import { useIsTouchInput } from "@/lib/touch-input";
import { noteDraftChanged } from "@/lib/typing-store";
import { useMessageEditor } from "@/lib/use-message-editor";

type MessageComposerFormProps = {
  placeholder: string;
  textChannelRef: TextChannelRef;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  height: number;
  isSending: boolean;
  isReplyDeleted: boolean;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  onDeleteMessage: (message: ActiveMessage) => void;
};

/** The message input. It alone follows the draft, so typing doesn't render
 * the messages above it again. With touch input, it also edits messages. */
export function MessageComposerForm({
  placeholder,
  textChannelRef,
  textareaRef,
  height,
  isSending,
  isReplyDeleted,
  onKeyDown,
  onSubmit,
  onDeleteMessage,
}: MessageComposerFormProps) {
  const channelKey = resourceKey(textChannelRef);
  const draft = useAtomValue(
    messageComposerAtom,
    (byChannelKey) => byChannelKey[channelKey]?.draft ?? ""
  );
  const files = useAtomValue(
    messageComposerAtom,
    (byChannelKey) => byChannelKey[channelKey]?.files ?? EMPTY_COMPOSER.files
  );
  const isTouchInput = useIsTouchInput();
  const messageEditor = useMessageEditor({
    channelKey,
    onDelete: onDeleteMessage,
  });
  // With a mouse, the row of the message edits it instead
  const editor = isTouchInput ? messageEditor : null;
  const editSession = editor?.session;

  // Restores the selection of each draft or edit, which share the input
  useLayoutEffect(() => {
    const input = textareaRef.current;
    if (!input) return;
    const { editing, selection } = getComposer(channelKey);
    restoreTextareaSelection(
      input,
      editSession && editing ? editing.selection : selection
    );
  }, [channelKey, editSession, textareaRef]);

  function handleDraftChange(input: HTMLTextAreaElement) {
    const nextDraft = input.value;
    const selection = readTextareaSelection(input);
    if (nextDraft !== draft) {
      noteDraftChanged(textChannelRef, nextDraft);
    }
    updateDraft(channelKey, nextDraft, selection);
  }

  function addFiles(added: readonly File[]) {
    if (editor) editor.handleAttach(added);
    else attachFiles(channelKey, added);
  }

  function removeFile(index: number) {
    updateComposer(channelKey, (state) => ({
      ...state,
      files: state.files.filter((_, other) => other !== index),
    }));
  }

  const updateText = editor ? editor.updateBody : handleDraftChange;
  const isBusy = editor ? editor.isSaving : isSending;
  let submitLabel = isSending ? "Sending message" : "Send message";
  if (editor) submitLabel = editor.isSaving ? "Saving edit" : "Save edit";

  return (
    <>
      {editor ? (
        <ComposerNotice
          cancelLabel="Cancel edit"
          isCancelDisabled={editor.isSaving}
          onCancel={editor.handleCancel}
        >
          Editing message
        </ComposerNotice>
      ) : null}
      {editor && editor.error !== null ? (
        <p role="alert" className="mb-2 px-4 text-xs text-destructive">
          {editor.error}
        </p>
      ) : null}
      <form
        className="rounded-3xl bg-muted/55 px-4 py-3 transition-colors focus-within:bg-muted/70"
        onSubmit={editor ? editor.handleSubmit : onSubmit}
      >
        <AttachedFiles
          className="mb-2"
          files={editor ? editor.attachments : files}
          isUploading={isBusy}
          onRemove={(index) => {
            if (editor) editor.handleRemoveAttachment(index);
            else removeFile(index);
            textareaRef.current?.focus();
          }}
        />
        <div className="flex items-end gap-3">
          <AttachFilesButton
            className="-mt-1.5 -ml-1 self-start"
            disabled={isBusy}
            isDefault
            onAttach={(added) => {
              addFiles(added);
              textareaRef.current?.focus();
            }}
          />
          <Textarea
            ref={textareaRef}
            value={editor ? editor.body : draft}
            onChange={(event) => {
              updateText(event.currentTarget);
            }}
            onFocus={() => {
              updateComposer(channelKey, (state) =>
                state.focusedInput === "draft"
                  ? state
                  : { ...state, focusedInput: "draft" }
              );
            }}
            onSelect={(event) => {
              updateText(event.currentTarget);
            }}
            onKeyDown={editor ? editor.handleKeyDown : onKeyDown}
            onPaste={(event) => {
              addFiles(takePastedFiles(event));
            }}
            aria-label={editor ? "Edit message" : undefined}
            placeholder={editor ? "Edit message" : placeholder}
            className="min-h-12 resize-none border-0 bg-transparent px-0 py-0.5 text-ellipsis shadow-none placeholder:truncate focus-visible:ring-0 dark:bg-transparent"
            // With touch input, it grows with its text instead of being resized,
            // and leaves room for the button above an open keyboard
            style={
              isTouchInput
                ? { maxHeight: "min(220px, var(--app-height) * 0.35)" }
                : { height }
            }
            disabled={isBusy}
          />
          <Button
            type="submit"
            size="icon"
            className="mb-0.5 size-10 rounded-2xl sm:not-pointer-coarse:hidden"
            disabled={
              isBusy ||
              (!editor &&
                (isReplyDeleted ||
                  (draft.trim().length === 0 && files.length === 0)))
            }
            aria-label={submitLabel}
          >
            <SendHorizonal className="size-4" />
          </Button>
        </div>
      </form>
    </>
  );
}
