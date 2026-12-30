import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { resourceKey } from "@runelink/sdk";
import type {
  DmChannelMember,
  DmChannelMembership,
  FullServerMembership,
  Profile,
  ServerMember,
  ServerMembership,
  ServerRef,
  UserRef,
} from "@runelink/sdk";
import { newestResource } from "@/lib/resource-version";
import { sameResource, userRefKey } from "@/lib/runelink-store-utils";
import { userName } from "@/lib/users-store";
import type { UsersState } from "@/lib/users-store";

/**
 * Adds or replaces one of the account's memberships. A new one goes last, as in
 * the host's order.
 */
export function upsertMembership(
  memberships: readonly ServerMembership[],
  next: ServerMembership
): readonly ServerMembership[] {
  const current = memberships.find(({ server }) =>
    sameResource(server, next.server)
  );
  if (!current) return [...memberships, next];
  return memberships.map((membership) =>
    membership === current ? next : membership
  );
}

/** Puts memberships in the order of `serverRefs`, with any others last. */
export function orderMemberships(
  memberships: readonly ServerMembership[],
  serverRefs: readonly ServerRef[]
): readonly ServerMembership[] {
  const indexByKey = new Map(
    serverRefs.map((serverRef, index) => [resourceKey(serverRef), index])
  );
  return Arr.sortWith(
    memberships,
    ({ server }) => indexByKey.get(resourceKey(server)) ?? serverRefs.length,
    Order.Number
  );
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

// Server and DM channel members, of which only those of servers have profiles
type Member = { readonly user: UserRef; readonly profile?: Profile | null };

/** Orders members by the names shown for them. */
export function memberNameOrder(
  userByRefKey: UsersState["userByRefKey"]
): Order.Order<Member> {
  const nameOf = ({ user, profile }: Member) =>
    profile?.display_name ?? userName(userByRefKey, user);
  return Order.make((left, right) =>
    Order.Number(
      nameOf(left).localeCompare(nameOf(right), undefined, {
        sensitivity: "base",
      }),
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
    profile: membership.profile,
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
