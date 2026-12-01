import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type { DmChannel, UserRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { LogOut, Pencil, UserPlus } from "lucide-react";
import { useState } from "react";
import { CopyOtherSubmenu } from "@/components/CopyOtherSubmenu";
import { IdIcon } from "@/components/icons/IdIcon";
import { TextInputDialog } from "@/components/TextInputDialog";
import { LeaveDialog } from "@/components/LeaveDialog";
import { SidebarActionsMenu } from "@/components/sidebar/SidebarActionsMenu";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { enteredUserRef } from "@/lib/account-storage";
import { getAppRoutePath } from "@/lib/app-route";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { formatTextChannelCliPath } from "@/lib/cli-path";
import { copyToClipboard } from "@/lib/clipboard";
import {
  addDmMember,
  dmChannelsAtom,
  findDmMembership,
  leaveDmChannel,
  updateDmChannelTitle,
} from "@/lib/dm-channels-store";
import { dmChannelName } from "@/lib/dm-display";
import type { GroupDmChannel } from "@/lib/dm-display";
import { UNKNOWN_USER_MESSAGE } from "@/lib/request-failure";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type DmActionsMenuProps = {
  contextMenu?: ReturnType<typeof useContextActionsMenu>;
  dmChannel: DmChannel;
  className?: string;
  forceVisible?: boolean;
};

// Why a user wasn't added to a group, or null once they are
function whyNotAdded(
  result: Effect.Success<ReturnType<typeof addDmMember>>,
  userRef: UserRef
): string | null {
  switch (result) {
    case "added": {
      return null;
    }
    case "already-member": {
      return `${userRef.name} is already a member.`;
    }
    case "unknown-user": {
      return UNKNOWN_USER_MESSAGE;
    }
  }
}

// The group as it was when the dialog opened, so that renaming fails rather
// than overwrites another admin's rename meanwhile
type DmDialog = {
  kind: "rename" | "add-member" | "leave";
  group: GroupDmChannel;
};

export function DmActionsMenu({
  contextMenu,
  dmChannel,
  className,
  forceVisible = false,
}: DmActionsMenuProps) {
  const [dialog, setDialog] = useState<DmDialog | null>(null);
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const role = useAtomValue(
    dmChannelsAtom,
    (state) => findDmMembership(state.memberships, dmChannel)?.role
  );
  const members = useAtomValue(
    dmChannelsAtom,
    (state) => state.membersByDmChannelKey[resourceKey(dmChannel)]
  );
  const name = dmChannelName(dmChannel, activeAccount, members);
  const group = dmChannel.kind === "group" ? dmChannel : null;

  function closeDialog() {
    setDialog(null);
  }

  return (
    <>
      <SidebarActionsMenu
        contextMenu={contextMenu}
        label={name}
        className={className}
        contentClassName="w-56"
        forceVisible={forceVisible}
      >
        {group && role === "admin" ? (
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              setDialog({ kind: "rename", group });
            }}
          >
            <Pencil className="size-4" />
            <span className="font-medium">Rename Group</span>
          </DropdownMenuItem>
        ) : null}
        {group ? (
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              setDialog({ kind: "add-member", group });
            }}
          >
            <UserPlus className="size-4" />
            <span className="font-medium">Add Member</span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            void copyToClipboard(dmChannel.id, `Copied DM ID: ${dmChannel.id}`);
          }}
        >
          <IdIcon className="size-4" />
          <span className="font-medium">Copy DM ID</span>
        </DropdownMenuItem>
        <CopyOtherSubmenu
          options={[
            {
              label: "DM Link",
              value: new URL(
                getAppRoutePath({ screen: "dm", dmChannelRef: dmChannel }),
                window.location.origin
              ).href,
              successLabel: "Copied DM link.",
            },
            {
              label: "Raw Text Channel ID",
              value: dmChannel.text_channel_id,
              successLabel: `Copied raw text channel ID: ${dmChannel.text_channel_id}`,
            },
            {
              label: "Path for CLI (Text Channel)",
              value: formatTextChannelCliPath(textChannelRefOf(dmChannel)),
              successLabel: "Copied CLI path (text channel).",
            },
          ]}
        />
        {group ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={() => {
                setDialog({ kind: "leave", group });
              }}
            >
              <LogOut className="size-4" />
              <span className="font-medium">Leave Group</span>
            </DropdownMenuItem>
          </>
        ) : null}
      </SidebarActionsMenu>

      {dialog?.kind === "rename" ? (
        <TextInputDialog
          onClose={closeDialog}
          title="Rename Group"
          label="Title"
          initialValue={dialog.group.title ?? ""}
          submitLabel="Save"
          pendingLabel="Saving..."
          onSubmit={(value) => {
            const title = value.trim();
            return updateDmChannelTitle(
              dialog.group,
              title === "" ? null : title
            ).pipe(Effect.as(null));
          }}
        />
      ) : null}
      {dialog?.kind === "add-member" ? (
        <TextInputDialog
          onClose={closeDialog}
          title="Add Member"
          label="User"
          placeholder="user@runelink.chat"
          submitLabel="Add Member"
          pendingLabel="Adding..."
          onSubmit={(value) =>
            Option.match(enteredUserRef(value), {
              onNone: () =>
                Effect.succeed(
                  "Enter the user as NAME@HOST, such as user@runelink.chat."
                ),
              onSome: (userRef) =>
                addDmMember(dialog.group, userRef).pipe(
                  Effect.map((result) => whyNotAdded(result, userRef))
                ),
            })
          }
        />
      ) : null}
      {dialog?.kind === "leave" ? (
        <LeaveDialog
          open
          onOpenChange={closeDialog}
          title="Leave Group?"
          description={`You will leave ${name} and remove it from your DMs. If you are its last member, the group will be deleted.`}
          confirmLabel="Leave Group"
          failureTitle="Couldn't leave group"
          onLeave={() => leaveDmChannel(dialog.group)}
        />
      ) : null}
    </>
  );
}
