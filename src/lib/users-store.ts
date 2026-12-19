import type { Message, ServerThread, User, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { sameUserRef } from "@/lib/account-storage";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { omitRecordKey } from "@/lib/record";
import {
  compareResourceVersions,
  newestResource,
} from "@/lib/resource-version";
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
  deletedUntilByRefKey: UsersState["deletedUntilByRefKey"],
  author: UserRef | null,
  time: string
): boolean {
  const deletedUntil = author && deletedUntilByRefKey[userRefKey(author)];
  return deletedUntil != null && Date.parse(time) < deletedUntil;
}

/**
 * The name shown for a user: their display name, or their username without
 * one. The cache has the current names of the users that others embed.
 */
export function userName(
  userByRefKey: UsersState["userByRefKey"],
  user: UserRef & { readonly display_name?: string | null }
): string {
  return (userByRefKey[userRefKey(user)] ?? user).display_name ?? user.name;
}

/**
 * Caches users that others embed, such as members, unless outdated. The
 * active account's profile comes only from its home host, since a peer host's
 * copy has the user role.
 */
export function cacheUsers(users: readonly User[]): void {
  const { userByRefKey } = getState(usersAtom);
  const activeAccount = authAtom.pipe(getState, getActiveAccount);
  const newer = new Map<string, User>();
  for (const user of users) {
    const key = userRefKey(user);
    const cached = newer.get(key) ?? userByRefKey[key];
    if (
      !sameUserRef(activeAccount, user) &&
      (cached === undefined || compareResourceVersions(user, cached) > 0)
    ) {
      newer.set(key, user);
    }
  }
  if (newer.size === 0) return;

  setState(usersAtom, {
    userByRefKey: { ...userByRefKey, ...Object.fromEntries(newer) },
  });
}

// Caches users that something made at a time embeds, unless their accounts
// were deleted since
function cacheUsersAt(
  embedded: readonly { users: readonly (User | null)[]; time: string }[]
): void {
  const { deletedUntilByRefKey } = getState(usersAtom);
  cacheUsers(
    embedded.flatMap(({ users, time }) =>
      users.filter(
        (user): user is User =>
          user !== null && !isDeletedSince(deletedUntilByRefKey, user, time)
      )
    )
  );
}

/** Caches the authors of messages and of the originals they reply to. */
export function cacheMessageAuthors(messages: readonly Message[]): void {
  cacheUsersAt(
    messages.map(({ author, reply_preview, created_at }) => ({
      users: [author, reply_preview?.author ?? null],
      time: created_at,
    }))
  );
}

/** Caches the creators of threads and the authors of their starters. */
export function cacheThreadUsers(threads: readonly ServerThread[]): void {
  cacheUsersAt(
    threads.map(({ creator, starter_preview, created_at }) => ({
      users: [creator, starter_preview?.author ?? null],
      time: created_at,
    }))
  );
}

export function applyUserUpsert(user: User): void {
  const key = userRefKey(user);
  setState(usersAtom, ({ userByRefKey }) => ({
    userByRefKey: {
      ...userByRefKey,
      [key]: newestResource(user, userByRefKey[key]),
    },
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

/** The messages without the authors that were deleted since they loaded. */
export function withoutDeletedAuthors(
  deletedUntilByRefKey: UsersState["deletedUntilByRefKey"],
  messages: readonly Message[]
): readonly Message[] {
  let changed = false;
  const updated = messages.map((original) => {
    // A reply comes after its original, so its time bounds the original's.
    const preview = original.reply_preview;
    const message =
      preview !== null &&
      isDeletedSince(deletedUntilByRefKey, preview.author, original.created_at)
        ? { ...original, reply_preview: { ...preview, author: null } }
        : original;
    if (message !== original) changed = true;
    if (
      !isDeletedSince(deletedUntilByRefKey, message.author, message.created_at)
    ) {
      return message;
    }
    changed = true;
    return { ...message, author: null };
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

  applyUserUpsert(reply.data);
  return reply.data;
});

/** Changes the account's display name, or clears it with null. */
export const updateDisplayName = Effect.fn("Users.updateDisplayName")(
  function* (userRef: UserRef, displayName: string | null) {
    const reply = yield* request({
      type: "users_update",
      data: {
        user_ref: userRef,
        user_update: { display_name: displayName },
      },
    });
    applyUserUpsert(reply.data);
  }
);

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
