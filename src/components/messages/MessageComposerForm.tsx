import { resourceKey } from "@runelink/sdk";
import type { ServerChannel, TextChannelRef } from "@runelink/sdk";
import type { KeyboardEvent, RefObject, SubmitEvent } from "react";
import { useAtomValue } from "@effect/atom-react";
import { SendHorizonal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  messageComposerAtom,
  updateComposer,
} from "@/lib/message-composer-store";
import {
  readTextareaSelection,
  sameTextareaSelection,
} from "@/lib/textarea-selection";
import { noteDraftChanged } from "@/lib/typing-store";

type MessageComposerFormProps = {
  channel: ServerChannel;
  textChannelRef: TextChannelRef | null;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  height: number;
  isSending: boolean;
  isReplyDeleted: boolean;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
};

/** The message input. It alone follows the draft, so typing doesn't render
 * the messages above it again. */
export function MessageComposerForm({
  channel,
  textChannelRef,
  textareaRef,
  height,
  isSending,
  isReplyDeleted,
  onKeyDown,
  onSubmit,
}: MessageComposerFormProps) {
  const channelKey = resourceKey(channel);
  const draft = useAtomValue(
    messageComposerAtom,
    (byChannelKey) => byChannelKey[channelKey]?.draft ?? ""
  );

  function updateDraft(input: HTMLTextAreaElement) {
    const nextDraft = input.value;
    const selection = readTextareaSelection(input);
    if (textChannelRef !== null && nextDraft !== draft) {
      noteDraftChanged(textChannelRef, nextDraft);
    }
    updateComposer(channelKey, (state) =>
      state.draft === nextDraft &&
      sameTextareaSelection(state.selection, selection)
        ? state
        : { ...state, draft: nextDraft, selection }
    );
  }

  return (
    <form
      className="flex items-end gap-3 rounded-3xl bg-muted/55 px-4 py-3 transition-colors focus-within:bg-muted/70"
      onSubmit={onSubmit}
    >
      <Textarea
        ref={textareaRef}
        value={draft}
        onChange={(event) => {
          updateDraft(event.currentTarget);
        }}
        onFocus={() => {
          updateComposer(channelKey, (state) =>
            state.focusedInput === "draft"
              ? state
              : { ...state, focusedInput: "draft" }
          );
        }}
        onSelect={(event) => {
          updateDraft(event.currentTarget);
        }}
        onKeyDown={onKeyDown}
        placeholder={`Message #${channel.title}`}
        className="min-h-12 resize-none border-0 bg-transparent px-0 py-0.5 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
        style={{ height: `${height}px` }}
        disabled={isSending}
      />
      <Button
        type="submit"
        size="icon"
        className="mb-0.5 size-10 rounded-2xl sm:hidden"
        disabled={isReplyDeleted || isSending || draft.trim().length === 0}
        aria-label={isSending ? "Sending message" : "Send message"}
      >
        <SendHorizonal className="size-4" />
      </Button>
    </form>
  );
}
