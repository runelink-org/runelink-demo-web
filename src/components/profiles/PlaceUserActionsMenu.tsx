import { resourceKey } from "@runelink/sdk";
import type { DmChannel, ServerRole, UserRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { useContext } from "react";
import { DmMemberActionsMenu } from "@/components/dms/DmMemberList";
import { ServerMemberActionsMenu } from "@/components/members/ServerMemberList";
import { UserActionsMenu } from "@/components/members/UserActionsMenu";
import { useMemberInPlace } from "@/components/profiles/use-member-in-place";
import { dmChannelsAtom } from "@/lib/dm-channels-store";
import { hasSeveralAdmins } from "@/lib/dm-display";
import { PlaceContext } from "@/lib/place-context";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type MenuProps = {
  // Without one, the menu has a button
  contextMenu?: ReturnType<typeof useContextActionsMenu>;
  userRef: UserRef;
  hidesProfile?: boolean;
};

function DmUserActionsMenu({
  dmChannel,
  ...props
}: MenuProps & {
  canModerateMembers: boolean;
  role: ServerRole | undefined;
  dmChannel: DmChannel;
}) {
  const members = useAtomValue(
    dmChannelsAtom,
    (state) => state.membersByDmChannelKey[resourceKey(dmChannel)]
  );
  return (
    <DmMemberActionsMenu
      {...props}
      contextOnly={props.contextMenu !== undefined}
      dmChannel={dmChannel}
      canStepDown={members !== undefined && hasSeveralAdmins(members)}
    />
  );
}

/**
 * The menu of a user where they are shown, who may no longer be a member. It
 * looks up their role.
 */
export function PlaceUserActionsMenu(props: MenuProps) {
  const place = useContext(PlaceContext);
  const role = useMemberInPlace(props.userRef)?.role;
  if (place === null) {
    return (
      <UserActionsMenu
        {...props}
        contextOnly={props.contextMenu !== undefined}
        canMessage
      />
    );
  }
  const { canModerateMembers } = place;
  return place.kind === "dm" ? (
    <DmUserActionsMenu
      {...props}
      role={role}
      canModerateMembers={canModerateMembers}
      dmChannel={place.dmChannel}
    />
  ) : (
    <ServerMemberActionsMenu
      {...props}
      contextOnly={props.contextMenu !== undefined}
      role={role}
      canModerateMembers={canModerateMembers}
      serverRef={place.serverRef}
    />
  );
}
