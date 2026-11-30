import type { ServerMember, ServerRef } from "@runelink/sdk";
import { MemberActionsMenu } from "@/components/members/MemberActionsMenu";
import type { MemberActionsMenuProps } from "@/components/members/MemberActionsMenu";
import { MemberList } from "@/components/members/MemberList";
import { deleteMembership, upsertMembership } from "@/lib/memberships-store";

type ServerMemberListProps = {
  serverRef: ServerRef;
  members: readonly ServerMember[];
  isLoading: boolean;
  error: string | null;
  canModerateMembers: boolean;
};

export function ServerMemberActionsMenu({
  serverRef,
  ...props
}: MemberActionsMenuProps & { serverRef: ServerRef }) {
  return (
    <MemberActionsMenu
      {...props}
      place="server"
      canMessage
      canStepDown
      onChangeRole={(role) =>
        upsertMembership({
          user_ref: props.userRef,
          server_ref: serverRef,
          role,
        })
      }
      onRemove={() => deleteMembership(serverRef, props.userRef)}
    />
  );
}

export function ServerMemberList({
  serverRef,
  members,
  isLoading,
  error,
  canModerateMembers,
}: ServerMemberListProps) {
  // TODO: Only list members who can access the selected channel (#14)
  return (
    <MemberList
      members={members}
      isLoading={isLoading}
      error={error}
      renderActions={(member, contextMenu) => (
        <ServerMemberActionsMenu
          contextMenu={contextMenu}
          serverRef={serverRef}
          userRef={member.user}
          role={member.role}
          canModerateMembers={canModerateMembers}
        />
      )}
    />
  );
}
