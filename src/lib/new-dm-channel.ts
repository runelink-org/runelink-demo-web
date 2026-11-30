import type { NewDmChannel, UserRef } from "@runelink/sdk";
import * as Option from "effect/Option";
import { enteredUserRef, sameUserRef } from "@/lib/account-storage";

// The users entered, separated by commas or spaces, if they all parse
function parseUserRefs(input: string): UserRef[] | null {
  const userRefs: UserRef[] = [];
  for (const entry of input.split(/[\s,]+/u)) {
    if (entry === "") continue;
    const userRef = enteredUserRef(entry);
    if (Option.isNone(userRef)) return null;
    userRefs.push(userRef.value);
  }
  return userRefs;
}

/** The DM channel the new message form asks for, or why it can't start. */
export function newDmChannelFromForm(
  form: { users: string; isGroup: boolean; title: string },
  account: UserRef | null
): NewDmChannel | string {
  const userRefs = parseUserRefs(form.users);
  if (userRefs === null || (userRefs.length === 0 && !form.isGroup)) {
    return "Enter users as NAME@HOST, such as user@runelink.chat.";
  }
  if (form.isGroup) {
    const title = form.title.trim();
    return {
      kind: "group",
      user_refs: userRefs,
      ...(title === "" ? {} : { title }),
    };
  }
  const [userRef, ...rest] = userRefs;
  if (userRef === undefined || rest.length > 0) {
    return "Turn on Group to message more than one user.";
  }
  if (sameUserRef(userRef, account)) {
    return "You can't start a DM with yourself.";
  }
  return { kind: "one_to_one", user_ref: userRef };
}
