import type { DmChannel, DmChannelMember } from "@runelink/sdk";
import { MemberActionsMenu } from "@/components/members/MemberActionsMenu";
import type { MemberActionsMenuProps } from "@/components/members/MemberActionsMenu";
import { MemberList } from "@/components/members/MemberList";
import {
  deleteDmMembership,
  upsertDmMembership,
} from "@/lib/dm-channels-store";
import { hasSeveralAdmins } from "@/lib/dm-display";

type DmMemberListProps = {
  dmChannel: DmChannel;
  members: readonly DmChannelMember[];
  isLoading: boolean;
  error: string | null;
  canModerateMembers: boolean;
};

export function DmMemberActionsMenu({
  dmChannel,
  ...props
}: MemberActionsMenuProps & { dmChannel: DmChannel; canStepDown: boolean }) {
  const isGroup = dmChannel.kind === "group";
  return (
    <MemberActionsMenu
      {...props}
      canModerateMembers={props.canModerateMembers && isGroup}
      place="group"
      canMessage={isGroup}
      onChangeRole={(role) =>
        upsertDmMembership({
          dm_channel_ref: dmChannel,
          user_ref: props.userRef,
          role,
        })
      }
      onRemove={() => deleteDmMembership(dmChannel, props.userRef)}
    />
  );
}

export function DmMemberList({
  dmChannel,
  members,
  isLoading,
  error,
  canModerateMembers,
}: DmMemberListProps) {
  const canStepDown = hasSeveralAdmins(members);
  return (
    <MemberList
      members={members}
      isLoading={isLoading}
      error={error}
      renderActions={(member, contextMenu) => (
        <DmMemberActionsMenu
          contextMenu={contextMenu}
          dmChannel={dmChannel}
          userRef={member.user}
          role={member.role}
          canModerateMembers={canModerateMembers}
          canStepDown={canStepDown}
        />
      )}
    />
  );
}
