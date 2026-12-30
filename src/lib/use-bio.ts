import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type { Host, Profile, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import {
  fetchProfileBio,
  fetchUserBio,
  profilesAtom,
} from "@/lib/profiles-store";
import { userRefKey } from "@/lib/runelink-store-utils";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import { usersAtom } from "@/lib/users-store";

export type Bio = {
  // Undefined until it loads
  bio: string | null | undefined;
  error: string | null;
};

/** The bio of a user's account. Null loads none. */
export function useUserBio(userRef: UserRef | null): Bio {
  const key = userRef && userRefKey(userRef);
  const updatedAt = useAtomValue(usersAtom, ({ userByRefKey }) =>
    key === null ? undefined : userByRefKey[key]?.updated_at
  );
  // Again when the user changes, as updates leave bios out
  const error = useLoadWhileConnected(
    () => (userRef === null ? Effect.void : fetchUserBio(userRef)),
    `${key} ${updatedAt}`
  );
  const bio = useAtomValue(profilesAtom, (state) =>
    key === null ? undefined : state.bioByUserRefKey[key]
  );
  return { bio, error };
}

/** The bio of a server profile or message profile. Null loads none. */
export function useProfileBio(host: Host | null, profile: Profile | null): Bio {
  const key =
    host === null || profile === null
      ? null
      : resourceKey({ host, id: profile.id });
  const error = useLoadWhileConnected(
    () =>
      host === null || profile === null
        ? Effect.void
        : Effect.asVoid(fetchProfileBio(host, profile.id)),
    `${key} ${profile?.updated_at}`
  );
  const bio = useAtomValue(profilesAtom, (state) =>
    key === null ? undefined : state.bioByProfileKey[key]
  );
  return { bio, error };
}
