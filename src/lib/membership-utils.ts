import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { resourceKey } from "@runelink/sdk";
import type {
  DmChannelMembership,
  FullServerMembership,
  ServerMember,
  ServerMembership,
  ServerRef,
  UserRef,
} from "@runelink/sdk";
import { compareTimestamps, newestResource } from "@/lib/resource-version";
import { sameResource, userRefKey } from "@/lib/runelink-store-utils";

const membershipOrder = Order.make<ServerMembership>((left, right) => {
  const byTitle = left.server.title.localeCompare(right.server.title);
  return Order.Number(
    byTitle === 0
      ? resourceKey(left.server).localeCompare(resourceKey(right.server))
      : byTitle,
    0
  );
});

export function sortMemberships(
  memberships: readonly ServerMembership[]
): readonly ServerMembership[] {
  return Arr.sort(memberships, membershipOrder);
}

export function upsertMembership(
  memberships: readonly ServerMembership[],
  nextMembership: ServerMembership
): readonly ServerMembership[] {
  return sortMemberships([
    ...removeMembership(memberships, nextMembership.server),
    nextMembership,
  ]);
}

export function removeMembership(
  memberships: readonly ServerMembership[],
  serverRef: ServerRef
): readonly ServerMembership[] {
  const key = resourceKey(serverRef);
  return memberships.filter(
    (membership) => resourceKey(membership.server) !== key
  );
}

/**
 * Adds or replaces one of the account's DM channel memberships. They are
 * listed as the host lists them, by when their DM channel was created, newest
 * first.
 */
export function upsertDmMembershipEntry(
  memberships: readonly DmChannelMembership[],
  next: DmChannelMembership
): readonly DmChannelMembership[] {
  const current = memberships.find((membership) =>
    sameResource(membership.dm_channel, next.dm_channel)
  );
  if (current) {
    return memberships.map((membership) =>
      membership === current
        ? {
            ...next,
            dm_channel: newestResource(next.dm_channel, current.dm_channel),
          }
        : membership
    );
  }
  const index = memberships.findIndex(
    (membership) =>
      compareTimestamps(
        membership.dm_channel.created_at,
        next.dm_channel.created_at
      ) < 0
  );
  return index === -1
    ? [...memberships, next]
    : [...memberships.slice(0, index), next, ...memberships.slice(index)];
}

// Server and DM channel members have the same shape
type Member = { readonly user: UserRef };

export const memberNameOrder = Order.make<Member>((left, right) =>
  Order.Number(
    left.user.name.localeCompare(right.user.name, undefined, {
      sensitivity: "base",
    }),
    0
  )
);

export function upsertMember<M extends Member>(
  members: readonly M[],
  nextMember: M
): readonly M[] {
  const key = userRefKey(nextMember.user);
  return [
    ...members.filter((member) => userRefKey(member.user) !== key),
    nextMember,
  ];
}

export function removeMember<M extends Member>(
  members: readonly M[],
  userRef: UserRef
): readonly M[] {
  const key = userRefKey(userRef);
  return members.filter((member) => userRefKey(member.user) !== key);
}

export function toServerMember(membership: FullServerMembership): ServerMember {
  return {
    user: membership.user,
    role: membership.role,
    joined_at: membership.joined_at,
    updated_at: membership.updated_at,
  };
}

export function toServerMembership(
  membership: FullServerMembership
): ServerMembership {
  return {
    server: membership.server,
    user_ref: membership.user,
    role: membership.role,
    joined_at: membership.joined_at,
    updated_at: membership.updated_at,
    synced_at: membership.synced_at,
  };
}
