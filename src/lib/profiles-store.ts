import { resourceKey } from "@runelink/sdk";
import type {
  FullProfile,
  Host,
  OwnedProfile,
  Profile,
  ProfileId,
  ProfileUpdate,
  ResourceKey,
  ServerMember,
  ServerRef,
  UserRef,
  UserUpdate,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import {
  applyMembershipUpsert,
  membershipsAtom,
} from "@/lib/memberships-store";
import type { MembershipsState } from "@/lib/memberships-store";
import { newestResource } from "@/lib/resource-version";
import { request } from "@/lib/runelink-session";
import {
  bindStoreToActiveAccount,
  userRefKey,
} from "@/lib/runelink-store-utils";
import {
  applyUserUpsert,
  fetchUserByRef,
  userName,
  usersAtom,
} from "@/lib/users-store";
import type { UsersState } from "@/lib/users-store";

type ProfilesState = {
  // Message profiles that changed since what embeds them loaded
  changedByKey: Record<ResourceKey<ProfileId>, Profile>;
  // The bios that were looked at, of users and of profiles
  bioByUserRefKey: Record<string, string | null>;
  bioByProfileKey: Record<ResourceKey<ProfileId>, string | null>;
};

const initialState: ProfilesState = {
  changedByKey: {},
  bioByUserRefKey: {},
  bioByProfileKey: {},
};

export const profilesAtom = stateAtom(initialState);

/** A message profile as it is now, which has the host of its messages. */
export function currentProfile(
  { changedByKey }: Pick<ProfilesState, "changedByKey">,
  host: Host,
  profile: Profile
): Profile {
  return newestResource(
    profile,
    changedByKey[resourceKey({ host, id: profile.id })]
  );
}

export function applyProfileUpsert({
  host,
  profile,
}: Pick<OwnedProfile, "host" | "profile">): void {
  const key = resourceKey({ host, id: profile.id });
  setState(profilesAtom, ({ changedByKey }) => ({
    changedByKey: {
      ...changedByKey,
      [key]: newestResource(profile, changedByKey[key]),
    },
  }));
}

// Kept for each list of members, as every name shown in a server looks here
const profilesByMembers = new WeakMap<
  readonly ServerMember[],
  ReadonlyMap<string, Profile>
>();

/** A member's server profile, if they have one and the members loaded. */
export function serverProfileOf(
  { membersByServerKey }: Pick<MembershipsState, "membersByServerKey">,
  serverRef: ServerRef,
  userRef: UserRef
): Profile | undefined {
  const members: readonly ServerMember[] | undefined =
    membersByServerKey[resourceKey(serverRef)];
  if (members === undefined) return undefined;
  let profiles = profilesByMembers.get(members);
  if (profiles === undefined) {
    profiles = new Map(
      members.flatMap(({ user, profile }) =>
        profile === null ? [] : [[userRefKey(user), profile]]
      )
    );
    profilesByMembers.set(members, profiles);
  }
  return profiles.get(userRefKey(userRef));
}

/** What names are shown from. */
export type NameSources = Pick<UsersState, "userByRefKey"> &
  Pick<MembershipsState, "membersByServerKey"> &
  Pick<ProfilesState, "changedByKey">;

export function getNameSources(): NameSources {
  const { userByRefKey } = getState(usersAtom);
  const { membersByServerKey } = getState(membershipsAtom);
  const { changedByKey } = getState(profilesAtom);
  return { userByRefKey, membersByServerKey, changedByKey };
}

/** The name shown for a user, in a server if one is given. */
export function shownUserName(
  sources: Pick<NameSources, "userByRefKey" | "membersByServerKey">,
  serverRef: ServerRef | null,
  user: Parameters<typeof userName>[1]
): string {
  return (
    (serverRef && serverProfileOf(sources, serverRef, user))?.display_name ??
    userName(sources.userByRefKey, user)
  );
}

function cacheProfileBio(
  host: Host,
  { id, bio }: Pick<FullProfile, "id" | "bio">
): void {
  setState(profilesAtom, ({ bioByProfileKey }) => ({
    bioByProfileKey: { ...bioByProfileKey, [resourceKey({ host, id })]: bio },
  }));
}

export const fetchUserBio = Effect.fn("Profiles.fetchUserBio")(function* (
  userRef: UserRef
) {
  const { bio } = yield* fetchUserByRef(userRef);
  setState(profilesAtom, ({ bioByUserRefKey }) => ({
    bioByUserRefKey: { ...bioByUserRefKey, [userRefKey(userRef)]: bio },
  }));
});

export const fetchProfileBio = Effect.fn("Profiles.fetchProfileBio")(function* (
  host: Host,
  id: ProfileId
) {
  const reply = yield* request({
    type: "profiles_get_by_ref",
    data: { profile_ref: { host, id } },
  });
  const { bio, ...profile } = reply.data;
  // Its name too, which may have changed while disconnected
  applyProfileUpsert({ host, profile });
  cacheProfileBio(host, { id, bio });
  return reply.data;
});

/** Changes the active account's profile. */
export const updateUserProfile = Effect.fn("Profiles.updateUser")(function* (
  userRef: UserRef,
  userUpdate: UserUpdate
) {
  const { data } = yield* request({
    type: "users_update",
    data: { user_ref: userRef, user_update: userUpdate },
  });
  applyUserUpsert(data);
  setState(profilesAtom, ({ bioByUserRefKey }) => ({
    bioByUserRefKey: { ...bioByUserRefKey, [userRefKey(userRef)]: data.bio },
  }));
});

/** The active account's server profile, whose members may not be loaded. */
export const fetchServerProfile = Effect.fn("Profiles.fetchServerProfile")(
  function* (serverRef: ServerRef, userRef: UserRef) {
    const { data } = yield* request({
      type: "memberships_get_by_user_and_server",
      data: { server_ref: serverRef, user_ref: userRef },
    });
    if (data.profile === null) return null;
    return yield* fetchProfileBio(serverRef.host, data.profile.id);
  }
);

/** Changes the active account's server profile. */
export const updateServerProfile = Effect.fn("Profiles.updateServerProfile")(
  function* (
    serverRef: ServerRef,
    userRef: UserRef,
    profileUpdate: ProfileUpdate
  ) {
    const { data } = yield* request({
      type: "memberships_update_profile",
      data: {
        server_ref: serverRef,
        user_ref: userRef,
        profile_update: profileUpdate,
      },
    });
    applyMembershipUpsert(data);
    if (data.profile !== null && profileUpdate.bio !== undefined) {
      cacheProfileBio(serverRef.host, {
        id: data.profile.id,
        bio: profileUpdate.bio,
      });
    }
  }
);

bindStoreToActiveAccount(() => {
  setState(profilesAtom, initialState);
});
