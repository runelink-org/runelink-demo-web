import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type { DmChannelMember, ServerMember, UserRef } from "@runelink/sdk";
import { useContext } from "react";
import { sameUserRef } from "@/lib/account-storage";
import { dmChannelsAtom } from "@/lib/dm-channels-store";
import { membershipsAtom } from "@/lib/memberships-store";
import { PlaceContext } from "@/lib/place-context";

/** A user as a member of the open server or DM channel, if they are one. */
export function useMemberInPlace(
  userRef: UserRef
): ServerMember | DmChannelMember | undefined {
  const place = useContext(PlaceContext);
  const serverMember = useAtomValue(membershipsAtom, (state) =>
    place?.kind === "server"
      ? state.membersByServerKey[resourceKey(place.serverRef)]?.find(
          ({ user }) => sameUserRef(user, userRef)
        )
      : undefined
  );
  const dmMember = useAtomValue(dmChannelsAtom, (state) =>
    place?.kind === "dm"
      ? state.membersByDmChannelKey[resourceKey(place.dmChannel)]?.find(
          ({ user }) => sameUserRef(user, userRef)
        )
      : undefined
  );
  return serverMember ?? dmMember;
}
