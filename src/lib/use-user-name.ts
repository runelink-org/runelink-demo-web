import type { Host, Profile, User, UserRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { useContext, useMemo } from "react";
import { membershipsAtom } from "@/lib/memberships-store";
import { PlaceContext, serverRefOfPlace } from "@/lib/place-context";
import {
  currentProfile,
  profilesAtom,
  serverProfileOf,
} from "@/lib/profiles-store";
import type { NameSources } from "@/lib/profiles-store";
import { userName, usersAtom } from "@/lib/users-store";

/** A user's server profile where they are shown, if they have one there. */
export function useServerProfile(userRef: UserRef | null): Profile | null {
  const serverRef = serverRefOfPlace(useContext(PlaceContext));
  return useAtomValue(membershipsAtom, (state) =>
    serverRef === null || userRef === null
      ? null
      : (serverProfileOf(state, serverRef, userRef) ?? null)
  );
}

/**
 * The name shown for a user, which follows changes to it. A deleted user,
 * whose messages no longer have an author, is null.
 */
export function useUserName(user: User | UserRef | null): string {
  const serverProfile = useServerProfile(user);
  const name = useAtomValue(usersAtom, ({ userByRefKey }) =>
    user === null ? "Deleted user" : userName(userByRefKey, user)
  );
  return serverProfile?.display_name ?? name;
}

/** The name shown for a message's author, which its profile replaces. */
export function useAuthorName(
  message: { host: Host; author: User | null; profile: Profile | null } | null
): string {
  const name = useUserName(message?.author ?? null);
  const profileName = useAtomValue(profilesAtom, (state) =>
    message === null || message.profile === null
      ? null
      : currentProfile(state, message.host, message.profile).display_name
  );
  return profileName ?? name;
}

/** What names are shown from, for lists that sort or filter by them. */
export function useNameSources(): NameSources {
  const userByRefKey = useAtomValue(usersAtom, (state) => state.userByRefKey);
  const membersByServerKey = useAtomValue(
    membershipsAtom,
    (state) => state.membersByServerKey
  );
  const changedByKey = useAtomValue(
    profilesAtom,
    (state) => state.changedByKey
  );
  return useMemo(
    () => ({ userByRefKey, membersByServerKey, changedByKey }),
    [userByRefKey, membersByServerKey, changedByKey]
  );
}
