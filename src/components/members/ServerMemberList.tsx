import type { ServerMember, ServerRef } from "@runelink/sdk";
import { MemberActionsMenu } from "@/components/members/MemberActionsMenu";
import type { MemberActionsMenuProps } from "@/components/members/MemberActionsMenu";
import { MemberList } from "@/components/members/MemberList";
import { deleteMembership, updateMembership } from "@/lib/memberships-store";
import { createBan } from "@/lib/server-access-store";
import { useProfileActions } from "@/lib/profile-actions-context";
import { memo } from "react";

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
  const { editServerProfile } = useProfileActions();
  return (
    <MemberActionsMenu
      {...props}
      place="server"
      canMessage
      canStepDown
      onChangeRole={(role) =>
        updateMembership(serverRef, props.userRef, { role })
      }
      onRemove={() => deleteMembership(serverRef, props.userRef)}
      onEditProfile={() => {
        editServerProfile(serverRef);
      }}
      onBan={() =>
        createBan(serverRef, {
          host: props.userRef.host,
          user_name: props.userRef.name,
        })
      }
    />
  );
}

// Memoized, so that switching channels in a server doesn't render it again
export const ServerMemberList = memo(ServerMemberListContent);

function ServerMemberListContent({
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
      renderActions={(member, contextMenu, autoFocus) => (
        <ServerMemberActionsMenu
          autoFocus={autoFocus}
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
