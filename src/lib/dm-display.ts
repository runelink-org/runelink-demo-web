import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import type { DmChannel, DmChannelMember, UserRef } from "@runelink/sdk";
import { sameUserRef } from "@/lib/account-storage";
import { memberNameOrder } from "@/lib/membership-utils";
import { compareTimestamps } from "@/lib/resource-version";

export type OneToOneDmChannel = Extract<DmChannel, { kind: "one_to_one" }>;
export type GroupDmChannel = Extract<DmChannel, { kind: "group" }>;

/** The user a one-to-one DM channel is with, other than the account. */
export function otherDmUserRef(
  dmChannel: OneToOneDmChannel,
  account: UserRef | null
): UserRef {
  const [first, second] = dmChannel.user_refs;
  return sameUserRef(first, account) ? second : first;
}

// Admins first, and then by name
const dmMemberOrder = Order.combine<DmChannelMember>(
  Order.mapInput(
    Order.Boolean,
    (member: DmChannelMember) => member.role !== "admin"
  ),
  memberNameOrder
);

/** A DM channel's members other than the account, in the order shown. */
export function otherDmMembers(
  members: readonly DmChannelMember[],
  account: UserRef | null
): DmChannelMember[] {
  return Arr.sort(
    members.filter((member) => !sameUserRef(member.user, account)),
    dmMemberOrder
  );
}

/** A group's title, if it has one that isn't blank. */
export function dmGroupTitle(dmChannel: DmChannel): string | null {
  if (dmChannel.kind !== "group") return null;
  const title = dmChannel.title?.trim();
  return title == null || title === "" ? null : title;
}

/**
 * The name the app shows for a DM channel. A group without a title is named
 * for its other members once they are listed, or for the account when it has
 * none.
 */
export function dmChannelName(
  dmChannel: DmChannel,
  account: UserRef | null,
  members: readonly DmChannelMember[] = []
): string {
  if (dmChannel.kind === "one_to_one") {
    return otherDmUserRef(dmChannel, account).name;
  }
  const title = dmGroupTitle(dmChannel);
  if (title !== null) return title;
  const names = otherDmMembers(members, account).map(
    (member) => member.user.name
  );
  if (names.length > 0) return names.join(", ");
  // Listed members include the account
  return members.length > 0 && account !== null
    ? `${account.name}'s Group`
    : "Group DM";
}

/**
 * How the app shows a DM channel: its name, and the users its avatar shows,
 * which are a one-to-one DM channel's other user or a group's first two other
 * members, the first in front.
 */
export function dmChannelDisplay(
  dmChannel: DmChannel,
  account: UserRef | null,
  members: readonly DmChannelMember[]
): { name: string; avatarUsers: UserRef[] } {
  return {
    name: dmChannelName(dmChannel, account, members),
    avatarUsers:
      dmChannel.kind === "one_to_one"
        ? [otherDmUserRef(dmChannel, account)]
        : otherDmMembers(members, account)
            .slice(0, 2)
            .map((member) => member.user),
  };
}

/** Whether a group's admins can remove their own role: its only one can't. */
export function hasSeveralAdmins(members: readonly DmChannelMember[]): boolean {
  return members.filter((member) => member.role === "admin").length > 1;
}

function compareStrings(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * The one-to-one DM channel to open with a user: the earliest created one,
 * with ties broken by host and then ID, since a pair can have several.
 */
export function primaryOneToOneDm(
  dmChannels: readonly DmChannel[],
  account: UserRef,
  userRef: UserRef
): OneToOneDmChannel | null {
  let primary: OneToOneDmChannel | null = null;
  for (const dmChannel of dmChannels) {
    if (dmChannel.kind !== "one_to_one") continue;
    const [first, second] = dmChannel.user_refs;
    const isPair =
      (sameUserRef(first, account) && sameUserRef(second, userRef)) ||
      (sameUserRef(first, userRef) && sameUserRef(second, account));
    if (!isPair) continue;
    if (
      primary === null ||
      (compareTimestamps(dmChannel.created_at, primary.created_at) ||
        compareStrings(dmChannel.host, primary.host) ||
        compareStrings(dmChannel.id, primary.id)) < 0
    ) {
      primary = dmChannel;
    }
  }
  return primary;
}
