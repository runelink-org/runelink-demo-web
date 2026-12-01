import type { NewDmChannel, UserRef } from "@runelink/sdk";
import * as Option from "effect/Option";
import { enteredUserRef, sameUserRef } from "@/lib/account-storage";

/** The users entered, separated by commas, whether or not they parse. */
export function userEntries(input: string): string[] {
  return input
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

// The users entered, if they all parse, with those entered without a host on
// the default host
function parseUserRefs(input: string, defaultHost?: string): UserRef[] | null {
  const userRefs: UserRef[] = [];
  for (const entry of userEntries(input)) {
    const userRef = enteredUserRef(entry, defaultHost);
    if (Option.isNone(userRef)) return null;
    userRefs.push(userRef.value);
  }
  return userRefs;
}

/**
 * The DM channel the new message form asks for, or why it can't start. More
 * than one user starts a group, and users entered without a host are on the
 * account's host.
 */
export function newDmChannelFromForm(
  form: { users: string; title: string },
  account: UserRef | null
): NewDmChannel | string {
  const userRefs = parseUserRefs(form.users, account?.host);
  const [userRef, ...rest] = userRefs ?? [];
  if (userRef === undefined) {
    return 'Enter users as "name" or "name@host", separated by commas.';
  }
  if (rest.length > 0) {
    const title = form.title.trim();
    return {
      kind: "group",
      user_refs: [userRef, ...rest],
      ...(title === "" ? {} : { title }),
    };
  }
  if (sameUserRef(userRef, account)) {
    return "You can't start a DM with yourself.";
  }
  return { kind: "one_to_one", user_ref: userRef };
}
