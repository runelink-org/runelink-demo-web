import { useAtomValue } from "@effect/atom-react";
import { useContext } from "react";
import { PlaceContext, serverRefOfPlace } from "@/lib/place-context";
import type { ProfileSubject } from "@/lib/profile-actions-context";
import { currentProfile, profilesAtom } from "@/lib/profiles-store";
import { useProfileBio, useUserBio } from "@/lib/use-bio";
import type { Bio } from "@/lib/use-bio";
import { useServerProfile, useUserName } from "@/lib/use-user-name";

/**
 * The name and bio of a profile. A message profile replaces all of it, and a
 * server profile what it has.
 */
export function useShownProfile({ userRef, messageProfile }: ProfileSubject): {
  name: string;
  bio: Bio;
} {
  const serverRef = serverRefOfPlace(useContext(PlaceContext));
  const userName = useUserName(userRef);
  const serverProfile = useServerProfile(userRef);
  const shownMessageProfile = useAtomValue(profilesAtom, (state) =>
    messageProfile
      ? currentProfile(state, messageProfile.host, messageProfile.profile)
      : null
  );
  const isUser = messageProfile == null;
  const accountBio = useUserBio(isUser ? userRef : null);
  const profileBio = useProfileBio(
    messageProfile?.host ?? serverRef?.host ?? null,
    isUser ? serverProfile : shownMessageProfile
  );
  // The account's shows only once the server profile is known to have none
  const isAccountBio =
    isUser && (serverProfile === null || profileBio.bio === null);
  return {
    name: shownMessageProfile?.display_name ?? userName,
    bio: isAccountBio ? accountBio : profileBio,
  };
}
