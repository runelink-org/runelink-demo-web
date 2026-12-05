import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type {
  ActiveMessage,
  Message,
  MessageRef,
  ResourceKey,
  TextChannelId,
} from "@runelink/sdk";
import * as Rec from "effect/Record";
import type { TextareaSelection } from "@/lib/textarea-selection";
import { appAtomRegistry, stateAtom } from "@/lib/atom-registry";
import { compareResourceVersions } from "@/lib/resource-version";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

type MessageEditState = {
  session: object;
  message: ActiveMessage;
  body: string;
  selection: TextareaSelection | null;
  isSaving: boolean;
  error: string | null;
};

export type ChannelComposerState = {
  focusedInput: "draft" | "edit";
  draft: string;
  selection: TextareaSelection | null;
  // Kept current by updates, since the window may move away from it
  replyTo: Message | null;
  editing: MessageEditState | null;
  sending: object | null;
  sendError: string | null;
};

export const EMPTY_COMPOSER: ChannelComposerState = {
  focusedInput: "draft",
  draft: "",
  selection: null,
  replyTo: null,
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

// Shows an edit or deletion of the message a reply is being written to.
export function updateReplyTarget(message: Message): void {
  updateComposer(resourceKey(textChannelRefOf(message)), (state) =>
    state.replyTo?.id === message.id &&
    compareResourceVersions(state.replyTo, message) < 0
      ? { ...state, replyTo: message }
      : state
  );
}

bindStoreToActiveAccount(() => {
  appAtomRegistry.set(messageComposerAtom, {});
});
