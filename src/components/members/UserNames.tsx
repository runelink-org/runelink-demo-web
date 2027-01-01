import type { UserRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { useContext } from "react";
import { sameUserRef } from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { PlaceContext, serverRefOfPlace } from "@/lib/place-context";
import { shownUserName } from "@/lib/profiles-store";
import { userRefKey } from "@/lib/runelink-store-utils";
import { useNameSources } from "@/lib/use-user-name";

const listFormat = new Intl.ListFormat("en");

/** Users' names in a sentence, such as "You, Ann, and 2 others". */
export function UserNames({
  userRefs,
  othersCount = 0,
  nameClassName,
}: {
  userRefs: readonly UserRef[];
  othersCount?: number;
  nameClassName?: string;
}) {
  const sources = useNameSources();
  const serverRef = serverRefOfPlace(useContext(PlaceContext));
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const names = userRefs.map((userRef) =>
    sameUserRef(userRef, activeAccount)
      ? "You"
      : shownUserName(sources, serverRef, userRef)
  );
  if (othersCount > 0) {
    names.push(`${othersCount} ${othersCount === 1 ? "other" : "others"}`);
  }
  // The list's names, in the order its parts name them
  const named = userRefs.values();
  return listFormat.formatToParts(names).map((part) => {
    if (part.type === "literal") return part.value;
    const userRef = named.next().value;
    return userRef === undefined ? (
      part.value
    ) : (
      <bdi key={userRefKey(userRef)} className={nameClassName}>
        {part.value}
      </bdi>
    );
  });
}
