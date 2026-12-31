import { textChannelRefOf } from "@runelink/sdk";
import type { ActiveMessage, ResourceKey, TextChannelId } from "@runelink/sdk";
import type { KeyboardEvent, SubmitEvent } from "react";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { sendWithFiles } from "@/lib/assets-store";
import { attachFilesToEdit } from "@/lib/file-input";
import { messageComposerAtom, updateEdit } from "@/lib/message-composer-store";
import { requestFailureMessage } from "@/lib/request-failure";
import { runPromise } from "@/lib/runtime";
import {
  readTextareaSelection,
  sameTextareaSelection,
} from "@/lib/textarea-selection";
import { isSubmitKey } from "@/lib/touch-input";
import { updateMessage } from "@/lib/update-message";

/** The open edit of a channel's message, for the input it's written in. */
export function useMessageEditor({
  channelKey,
  onCancel,
  onDelete,
}: {
  channelKey: ResourceKey<TextChannelId>;
  onCancel?: () => void;
  // Saving an empty message offers to delete it
  onDelete: (message: ActiveMessage) => void;
}) {
  const editing = useAtomValue(
    messageComposerAtom,
    (byChannelKey) => byChannelKey[channelKey]?.editing ?? null
  );
  if (editing === null) return null;
  const { session, message, body, attachments, selection, isSaving, error } =
    editing;

  function updateBody(input: HTMLTextAreaElement) {
    const nextSelection = readTextareaSelection(input);
    if (
      body === input.value &&
      sameTextareaSelection(selection, nextSelection)
    ) {
      return;
    }
    updateEdit(channelKey, session, {
      body: input.value,
      selection: nextSelection,
    });
  }

  function handleRemoveAttachment(index: number) {
    updateEdit(channelKey, session, {
      attachments: attachments.filter((_, other) => other !== index),
    });
  }

  function handleAttach(added: readonly File[]) {
    attachFilesToEdit(channelKey, added);
  }

  function handleCancel() {
    if (isSaving) return;
    updateEdit(channelKey, session, null);
    onCancel?.();
  }

  function save() {
    if (isSaving) return;
    if (!body.trim() && attachments.length === 0) {
      onDelete(message);
      return;
    }
    updateEdit(channelKey, session, { isSaving: true, error: null });
    const added = attachments.filter((file) => file instanceof File);
    const keptIds = attachments.flatMap((file) =>
      file instanceof File ? [] : [file.id]
    );
    void runPromise(
      sendWithFiles(textChannelRefOf(message), added, (assetIds) =>
        updateMessage(message, {
          // Only spaces would be shown as a blank line
          body: body.trim() === "" ? "" : body,
          // Omitted if unchanged, since the message may list a file that was
          // deleted with another message, which the host would refuse
          attachments:
            attachments === message.attachments
              ? undefined
              : [...keptIds, ...assetIds],
          expected_updated_at: message.updated_at,
        })
      ).pipe(
        Effect.match({
          onSuccess: () => {
            updateEdit(channelKey, session, null);
          },
          onFailure: (failure) => {
            updateEdit(channelKey, session, {
              error:
                failure._tag === "RunelinkConflictError"
                  ? "The message changed since you opened the editor. Cancel and reopen it to load the latest version."
                  : requestFailureMessage(failure),
            });
          },
        }),
        Effect.ensuring(
          Effect.sync(() => {
            updateEdit(channelKey, session, { isSaving: false });
          })
        )
      )
    );
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    save();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      handleCancel();
    } else if (isSubmitKey(event)) {
      event.preventDefault();
      save();
    }
  }

  return {
    session,
    body,
    attachments,
    isSaving,
    error,
    updateBody,
    handleRemoveAttachment,
    handleAttach,
    handleCancel,
    handleSubmit,
    handleKeyDown,
  };
}
