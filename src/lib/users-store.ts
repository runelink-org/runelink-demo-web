import type { Message, User, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { sameUserRef } from "@/lib/account-storage";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { omitRecordKey } from "@/lib/record";
import { compareResourceVersions } from "@/lib/resource-version";
import { request } from "@/lib/runelink-session";
import {
  bindStoreToActiveAccount,
  userRefKey,
} from "@/lib/runelink-store-utils";

export type UsersState = {
  userByRefKey: Record<string, User>;
  // Until when messages by each deleted user's name are by the deleted
  // account, even in a copy that was loading. Later ones are by a new account
  // with the same name.
  deletedUntilByRefKey: Record<string, number>;
};

const initialState: UsersState = {
  userByRefKey: {},
  deletedUntilByRefKey: {},
};

// Hosts reserve a deleted user's name for over an hour, so messages by a new
// account come later than this after the deletion. The margin covers the
// difference between this client's clock and hosts' clocks, and the update's
// delay.
const DELETED_NAME_MARGIN_MS = 30 * 60 * 1000;

export const usersAtom = stateAtom(initialState);

// Whether an author's account was deleted after this time
function isDeletedSince(
  state: UsersState,
  author: UserRef | null,
  time: string
): boolean {
  const deletedUntil = author && state.deletedUntilByRefKey[userRefKey(author)];
  return deletedUntil != null && Date.parse(time) < deletedUntil;
}

function isByDeletedUser(state: UsersState, message: Message): boolean {
  return isDeletedSince(state, message.author, message.created_at);
}

/**
 * Caches messages' authors, unless outdated. The active account's profile
 * comes only from its home host, since a peer host's copy has the user role.
 * Peer hosts' copies may also have their own versions, which is harmless
 * while message authors only show names.
 */
export function cacheMessageAuthors(messages: readonly Message[]): void {
  const state = getState(usersAtom);
  const activeAccount = authAtom.pipe(getState, getActiveAccount);
  const authors = new Map<string, User>();
  for (const message of messages) {
    if (!message.author || isByDeletedUser(state, message)) continue;
    const key = userRefKey(message.author);
    const cached = authors.get(key) ?? state.userByRefKey[key];
    if (
      !sameUserRef(activeAccount, message.author) &&
      (cached === undefined ||
        compareResourceVersions(message.author, cached) > 0)
    ) {
      authors.set(key, message.author);
    }
  }
  if (authors.size === 0) return;

  setState(usersAtom, (currentState) => ({
    userByRefKey: {
      ...currentState.userByRefKey,
      ...Object.fromEntries(authors),
    },
  }));
}

export function applyUserUpsert(user: User): void {
  const key = userRefKey(user);
  if (!(key in getState(usersAtom).userByRefKey)) {
    return;
  }

  setState(usersAtom, (currentState) => ({
    userByRefKey: { ...currentState.userByRefKey, [key]: user },
  }));
}

export function markUserDeleted(userRef: UserRef): void {
  const key = userRefKey(userRef);
  setState(usersAtom, (state) => ({
    userByRefKey: omitRecordKey(state.userByRefKey, key),
    deletedUntilByRefKey: {
      ...state.deletedUntilByRefKey,
      [key]: Date.now() + DELETED_NAME_MARGIN_MS,
    },
  }));
}

/** The messages with their authors as currently known. */
export function withCurrentAuthors(
  state: UsersState,
  messages: readonly Message[]
): readonly Message[] {
  let changed = false;
  const updated = messages.map((original) => {
    // A reply comes after its original, so its time bounds the original's.
    const preview = original.reply_preview;
    const message =
      preview !== null &&
      isDeletedSince(state, preview.author, original.created_at)
        ? { ...original, reply_preview: { ...preview, author: null } }
        : original;
    if (message !== original) changed = true;
    if (message.author === null) return message;
    if (isByDeletedUser(state, message)) {
      changed = true;
      return { ...message, author: null };
    }
    const cached = state.userByRefKey[userRefKey(message.author)];
    // Another copy of the same version would only change its identity
    if (
      cached === undefined ||
      cached.updated_at === message.author.updated_at
    ) {
      return message;
    }
    changed = true;
    return { ...message, author: cached };
  });
  // The same array while nothing changed, so rendering can skip it
  return changed ? updated : messages;
}

export const fetchUserByRef = Effect.fn("Users.fetchByRef")(function* (
  userRef: UserRef
) {
  const reply = yield* request({
    type: "users_get_by_ref",
    data: { user_ref: userRef },
  });

  setState(usersAtom, (state) => ({
    userByRefKey: {
      ...state.userByRefKey,
      [userRefKey(reply.data)]: reply.data,
    },
  }));

  return reply.data;
});

/** Which of the users don't exist, such as after a DM couldn't find one. */
export const findMissingUsers = Effect.fn("Users.findMissing")(function* (
  userRefs: readonly UserRef[]
) {
  const isMissing = yield* Effect.forEach(
    userRefs,
    (userRef) =>
      fetchUserByRef(userRef).pipe(
        Effect.as(false),
        Effect.catchTags({ RunelinkNotFoundError: () => Effect.succeed(true) }),
        // Any other failure leaves it unknown, so the message stays general
        Effect.orElseSucceed(() => false)
      ),
    { concurrency: 8 }
  );
  return userRefs.filter((_, index) => isMissing[index]);
});

bindStoreToActiveAccount(() => {
  setState(usersAtom, initialState);
});
