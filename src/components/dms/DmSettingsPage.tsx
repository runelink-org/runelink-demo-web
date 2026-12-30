import type { DmChannel, DmChannelMember } from "@runelink/sdk";
import { Users } from "lucide-react";
import { DetailsSection } from "@/components/DetailsSection";
import { DmMemberActionsMenu } from "@/components/dms/DmMemberList";
import { MembersTable } from "@/components/members/MembersTable";
import { SettingsLayout } from "@/components/SettingsLayout";
import { hasSeveralAdmins } from "@/lib/dm-display";

export function DmSettingsPage({
  dmChannel,
  name,
  members,
  isLoading,
  error,
  canModerateMembers,
  onDone,
}: {
  dmChannel: DmChannel;
  name: string;
  members: readonly DmChannelMember[];
  isLoading: boolean;
  error: string | null;
  canModerateMembers: boolean;
  onDone: () => void;
}) {
  const isGroup = dmChannel.kind === "group";
  const canStepDown = hasSeveralAdmins(members);
  return (
    <SettingsLayout
      noun={isGroup ? "Group" : "DM"}
      title={name}
      onBack={onDone}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <DetailsSection
          host={dmChannel.host}
          createdAt={dmChannel.created_at}
        />
        <section>
          <div className="flex items-center gap-2">
            <Users className="size-4 text-muted-foreground" />
            <h2 className="text-base font-semibold text-foreground">Members</h2>
          </div>
          <div className="mt-5">
            <MembersTable
              members={members}
              isLoading={isLoading}
              error={error}
              // The users of a one-to-one DM have the same role
              showsRoles={isGroup}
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
          </div>
        </section>
      </div>
    </SettingsLayout>
  );
}
