import { MAX_TYPING_CHANNELS, resourceKey } from "@runelink/sdk";
import type { ChannelTyping, TextChannelRef, UserRef } from "@runelink/sdk";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import { sameUserRef } from "@/lib/account-storage";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import { omitRecordKey, omitRecordKeys } from "@/lib/record";
import { request } from "@/lib/runelink-session";
import {
  bindStoreToActiveAccount,
  bindStoreToSocket,
} from "@/lib/runelink-store-utils";

// How long the account keeps typing in a channel after its last change to the
// draft there, wherever it navigates meanwhile
const DRAFT_TYPING_MS = 30_000;
// How long it keeps typing after clearing the draft, in case it starts again
const CLEARED_TYPING_MS = 2000;

type TypingState = {
  // Who is typing in each text channel, as its host last said, which may
  // include the connected account
  userRefsByTextChannelKey: Partial<Record<string, readonly UserRef[]>>;
};

type AccountTypingState = {
  // When the account stops typing in each text channel it is typing in
  typingByTextChannelKey: Partial<
    Record<string, { textChannelRef: TextChannelRef; endsAt: number }>
  >;
};

const latestFirst = Order.mapInput(
  Order.flip(Order.Number),
  (entry: { endsAt: number }) => entry.endsAt
);

export const typingAtom = stateAtom<TypingState>({
  userRefsByTextChannelKey: {},
});

export const accountTypingAtom = stateAtom<AccountTypingState>({
  typingByTextChannelKey: {},
});

export function applyChannelTyping({
  text_channel_ref,
  user_refs,
}: ChannelTyping): void {
  const key = resourceKey(text_channel_ref);
  const { userRefsByTextChannelKey } = getState(typingAtom);
  if (user_refs.length === 0 && !(key in userRefsByTextChannelKey)) return;
  setState(typingAtom, {
    userRefsByTextChannelKey:
      user_refs.length === 0
        ? omitRecordKey(userRefsByTextChannelKey, key)
        : { ...userRefsByTextChannelKey, [key]: user_refs },
  });
}

/** Forgets who is typing in channels the account can no longer see, since
 * its host only says who is typing again where someone is. */
export function forgetChannelTyping(textChannelKeys: readonly string[]): void {
  const { userRefsByTextChannelKey } = getState(typingAtom);
  if (!textChannelKeys.some((key) => key in userRefsByTextChannelKey)) return;
  setState(typingAtom, {
    userRefsByTextChannelKey: omitRecordKeys(
      userRefsByTextChannelKey,
      textChannelKeys
    ),
  });
}

/** A user's new message ends their typing there, even before their host says
 * so. */
export function applyMessageSent(
  textChannelRef: TextChannelRef,
  author: UserRef
): void {
  const key = resourceKey(textChannelRef);
  const userRefs = getState(typingAtom).userRefsByTextChannelKey[key];
  if (!userRefs?.some((userRef) => sameUserRef(userRef, author))) return;
  applyChannelTyping({
    text_channel_ref: textChannelRef,
    user_refs: userRefs.filter((userRef) => !sameUserRef(userRef, author)),
  });
}

/** The account changed its draft in a channel. */
export function noteDraftChanged(
  textChannelRef: TextChannelRef,
  draft: string,
  now = Date.now()
): void {
  const key = resourceKey(textChannelRef);
  const current = getState(accountTypingAtom).typingByTextChannelKey[key];
  let endsAt = now + DRAFT_TYPING_MS;
  if (draft.trim() === "") {
    if (current === undefined) return;
    endsAt = Math.min(current.endsAt, now + CLEARED_TYPING_MS);
  }
  setState(accountTypingAtom, (state) => ({
    typingByTextChannelKey: {
      ...state.typingByTextChannelKey,
      [key]: { textChannelRef, endsAt },
    },
  }));
}

/** The account sent a message, which ends its typing there. */
export function noteMessageSent(textChannelRef: TextChannelRef): void {
  forgetTyping([resourceKey(textChannelRef)]);
}

/** Forgets the channels whose typing ended by `now`, returning when the next
 * one ends. */
export function forgetEndedTyping(now = Date.now()): number | null {
  const typing = Object.entries(
    getState(accountTypingAtom).typingByTextChannelKey
  );
  forgetTyping(
    typing.flatMap(([key, entry]) =>
      entry !== undefined && entry.endsAt <= now ? [key] : []
    )
  );
  const pending = typing.flatMap(([, entry]) =>
    entry !== undefined && entry.endsAt > now ? [entry.endsAt] : []
  );
  return pending.length === 0 ? null : Math.min(...pending);
}

function forgetTyping(keys: readonly string[]): void {
  const { typingByTextChannelKey } = getState(accountTypingAtom);
  if (!keys.some((key) => key in typingByTextChannelKey)) return;
  setState(accountTypingAtom, {
    typingByTextChannelKey: omitRecordKeys(typingByTextChannelKey, keys),
  });
}

/** The channels the account is typing in, the most recent ones if there are
 * too many. */
export function selectTypingChannelRefs(
  state: AccountTypingState,
  now = Date.now()
): TextChannelRef[] {
  const typing = Object.values(state.typingByTextChannelKey).flatMap((entry) =>
    entry !== undefined && entry.endsAt > now ? [entry] : []
  );
  return Arr.sort(typing, latestFirst)
    .slice(0, MAX_TYPING_CHANNELS)
    .map((entry) => entry.textChannelRef);
}

export const sendTypingChannels = Effect.fn("Typing.sendTypingChannels")(
  function* (textChannelRefs: readonly TextChannelRef[]) {
    yield* request({
      type: "presence_typing_update",
      data: { text_channel_refs: textChannelRefs },
    });
  }
);

// Who is typing belongs to the socket, like presence statuses, and where the
// account is typing belongs to the account.
bindStoreToSocket(() => {
  setState(typingAtom, { userRefsByTextChannelKey: {} });
});
bindStoreToActiveAccount(() => {
  setState(accountTypingAtom, { typingByTextChannelKey: {} });
});
