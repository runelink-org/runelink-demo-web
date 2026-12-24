import type { User, UserRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { userName, usersAtom } from "@/lib/users-store";

/**
 * The name shown for a user, which follows changes to it. A deleted user,
 * whose messages no longer have an author, is null.
 */
export function useUserName(user: User | UserRef | null): string {
  return useAtomValue(usersAtom, ({ userByRefKey }) =>
    user === null ? "Deleted user" : userName(userByRefKey, user)
  );
}
