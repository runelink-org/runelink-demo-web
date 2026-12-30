import type { Host, Profile, ServerRef, UserRef } from "@runelink/sdk";
import { createContext, useContext } from "react";
import { PlaceContext } from "@/lib/place-context";
import type { Place } from "@/lib/place-context";

/** Whose profile to show, and what shows in place of it. */
export type ProfileSubject = {
  userRef: UserRef;
  // The profile of the message that it was opened from, on the message's host
  messageProfile?: { host: Host; profile: Profile } | null;
};

export type ProfileActions = {
  openCard: (
    subject: ProfileSubject,
    place: Place | null,
    anchor: HTMLElement
  ) => void;
  openFull: (subject: ProfileSubject, place: Place | null) => void;
  editServerProfile: (serverRef: ServerRef) => void;
};

export const ProfileActionsContext = createContext<ProfileActions | null>(null);

/** Opens profiles as they are where this is used. */
export function useProfileActions() {
  const actions = useContext(ProfileActionsContext);
  if (actions === null) throw new Error("There is no ProfileProvider");
  const { openCard, openFull, editServerProfile } = actions;
  const place = useContext(PlaceContext);
  return {
    openCard: (subject: ProfileSubject, anchor: HTMLElement) => {
      openCard(subject, place, anchor);
    },
    openFull: (subject: ProfileSubject) => {
      openFull(subject, place);
    },
    editServerProfile,
  };
}
