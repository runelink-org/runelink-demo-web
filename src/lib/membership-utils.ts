import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { resourceKey } from "@runelink/sdk";
import type {
  DmChannelMember,
  DmChannelMembership,
  FullServerMembership,
  ServerMember,
  ServerMembership,
  ServerRef,
  UserRef,
} from "@runelink/sdk";
import { newestResource } from "@/lib/resource-version";
import { sameResource, userRefKey } from "@/lib/runelink-store-utils";
import { userName } from "@/lib/users-store";
import type { UsersState } from "@/lib/users-store";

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
 * Adds or replaces one of the account's DM channel memberships. A new one,
 * just started or joined, goes first, as the host lists DM channels by their
 * latest message.
 */
export function upsertDmMembershipEntry(
  memberships: readonly DmChannelMembership[],
  next: DmChannelMembership
): readonly DmChannelMembership[] {
  const current = memberships.find((membership) =>
    sameResource(membership.dm_channel, next.dm_channel)
  );
  if (!current) return [next, ...memberships];
  return memberships.map((membership) =>
    membership === current
      ? {
          ...next,
          dm_channel: newestResource(next.dm_channel, current.dm_channel),
        }
      : membership
  );
}

// Server and DM channel members have the same shape
type Member = { readonly user: UserRef };

/** Orders members by the names shown for them. */
export function memberNameOrder(
  userByRefKey: UsersState["userByRefKey"]
): Order.Order<Member> {
  return Order.make((left, right) =>
    Order.Number(
      userName(userByRefKey, left.user).localeCompare(
        userName(userByRefKey, right.user),
        undefined,
        { sensitivity: "base" }
      ),
      0
    )
  );
}

/** Orders members with admins first, and then by name. */
export function memberOrder(
  userByRefKey: UsersState["userByRefKey"]
): Order.Order<ServerMember | DmChannelMember> {
  return Order.combine(
    Order.mapInput(
      Order.Boolean,
      (member: ServerMember | DmChannelMember) => member.role !== "admin"
    ),
    memberNameOrder(userByRefKey)
  );
}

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
