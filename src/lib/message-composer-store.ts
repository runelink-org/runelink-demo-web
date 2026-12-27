import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type {
  ActiveMessage,
  Asset,
  Message,
  MessageId,
  MessageIdempotencyKey,
  MessageRef,
  ResourceKey,
  TextChannelId,
} from "@runelink/sdk";
import * as Rec from "effect/Record";
import { sameTextareaSelection } from "@/lib/textarea-selection";
import type { TextareaSelection } from "@/lib/textarea-selection";
import { appAtomRegistry, stateAtom } from "@/lib/atom-registry";
import { newIdempotencyKey } from "@/lib/idempotency-key";
import { compareResourceVersions } from "@/lib/resource-version";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

type MessageEditState = {
  session: object;
  message: ActiveMessage;
  body: string;
  // The ones it keeps, then new files, which are uploaded once it is saved
  attachments: readonly (Asset | File)[];
  selection: TextareaSelection | null;
  isSaving: boolean;
  error: string | null;
};

// The message the draft replies to or starts a thread from
export type ComposerTarget = {
  kind: "reply" | "thread";
  message: Message;
};

// The last message or thread that a draft was sent as
type SendAttempt = {
  key: MessageIdempotencyKey;
  body: string;
  files: readonly File[];
  targetKind: ComposerTarget["kind"] | null;
  targetId: MessageId | null;
};

export type ChannelComposerState = {
  focusedInput: "draft" | "edit";
  draft: string;
  selection: TextareaSelection | null;
  // Uploaded once the draft is sent
  files: readonly File[];
  // Kept current by updates, since the window may move away from it
  target: ComposerTarget | null;
  // Kept if sending fails, until the draft is emptied, since the host may have
  // stored the message all the same
  attempt: SendAttempt | null;
  editing: MessageEditState | null;
  sending: object | null;
  sendError: string | null;
};

export const EMPTY_COMPOSER: ChannelComposerState = {
  focusedInput: "draft",
  draft: "",
  selection: null,
  files: [],
  target: null,
  attempt: null,
  editing: null,
  sending: null,
  sendError: null,
};

// Composer state by text channel key
export const messageComposerAtom = stateAtom<
  Record<ResourceKey<TextChannelId>, ChannelComposerState>
>({});

export function getComposer(
  channelKey: ResourceKey<TextChannelId>
): ChannelComposerState {
  return appAtomRegistry.get(messageComposerAtom)[channelKey] ?? EMPTY_COMPOSER;
}

export function updateComposer(
  channelKey: ResourceKey<TextChannelId>,
  update: (state: ChannelComposerState) => ChannelComposerState
): void {
  appAtomRegistry.update(messageComposerAtom, (byChannelKey) => {
    const current = byChannelKey[channelKey] ?? EMPTY_COMPOSER;
    const next = update(current);
    if (next === current) return byChannelKey;
    return { ...byChannelKey, [channelKey]: next };
  });
}

export function updateDraft(
  channelKey: ResourceKey<TextChannelId>,
  draft: string,
  selection: TextareaSelection
): void {
  updateComposer(channelKey, (state) =>
    state.draft === draft && sameTextareaSelection(state.selection, selection)
      ? state
      : {
          ...state,
          draft,
          selection,
          // What is written next is another message, even with the same text
          attempt:
            draft.trim() === "" && state.files.length === 0
              ? null
              : state.attempt,
        }
  );
}

/**
 * The attempt to send a body and files with. A retry of the previous one keeps
 * its key, so that the host doesn't store the message twice.
 */
export function nextAttempt(
  previous: SendAttempt | null,
  body: string,
  files: readonly File[],
  target: ComposerTarget | null
): SendAttempt {
  const targetKind = target?.kind ?? null;
  const targetId = target?.message.id ?? null;
  return previous?.body === body &&
    previous.files === files &&
    previous.targetKind === targetKind &&
    previous.targetId === targetId
    ? previous
    : { key: newIdempotencyKey(), body, files, targetKind, targetId };
}

export function updateEdit(
  channelKey: ResourceKey<TextChannelId>,
  session: object,
  patch: Partial<MessageEditState> | null
): void {
  updateComposer(channelKey, (state) => {
    // A completed request must not overwrite a new edit or a new account's state.
    if (state.editing?.session !== session) return state;
    return {
      ...state,
      editing: patch ? { ...state.editing, ...patch } : null,
      focusedInput: patch ? state.focusedInput : "draft",
    };
  });
}

// Closes the edit of a message, and returns whether one was open.
export function closeMessageEdit(messageRef: MessageRef): boolean {
  const byChannelKey = appAtomRegistry.get(messageComposerAtom);
  const key = resourceKey(messageRef);
  for (const [channelKey, { editing }] of Rec.toEntries(byChannelKey)) {
    if (editing != null && resourceKey(editing.message) === key) {
      updateEdit(channelKey, editing.session, null);
      return true;
    }
  }
  return false;
}

// Shows an edit or deletion of the message a reply or thread is being written
// to.
export function updateReplyTarget(message: Message): void {
  updateComposer(resourceKey(textChannelRefOf(message)), (state) =>
    state.target?.message.id === message.id &&
    compareResourceVersions(state.target.message, message) < 0
      ? { ...state, target: { ...state.target, message } }
      : state
  );
}

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(messageComposerAtom, {});
});
