import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import type {
  DmChannel,
  DmChannelMember,
  ServerRole,
  UserRef,
} from "@runelink/sdk";
import { memberNameOrder } from "@/components/members/member-display";
import { sameUserRef } from "@/lib/account-storage";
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

type DmMember = { readonly user: UserRef; readonly role: ServerRole };

// Admins first, and then by name
const dmMemberOrder = Order.combine<DmMember>(
  Order.mapInput(Order.Boolean, (member: DmMember) => member.role !== "admin"),
  memberNameOrder
);

/** A DM channel's members other than the account, in the order shown. */
export function otherDmMembers<M extends DmMember>(
  members: readonly M[],
  account: UserRef | null
): M[] {
  return Arr.sort(
    members.filter((member) => !sameUserRef(member.user, account)),
    dmMemberOrder
  );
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
  const title = dmChannel.title?.trim();
  if (title != null && title !== "") return title;
  const names = otherDmMembers(members, account).map(
    (member) => member.user.name
  );
  if (names.length > 0) return names.join(", ");
  // Listed members include the account
  return members.length > 0 && account !== null
    ? `${account.name}'s Group`
    : "Group DM";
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
