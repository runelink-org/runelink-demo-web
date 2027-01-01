import { textChannelRefOf } from "@runelink/sdk";
import type { DmChannel } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { LogOut, Pencil, Settings, UserPlus } from "lucide-react";
import { useState } from "react";
import { CopyOtherSubmenu } from "@/components/CopyOtherSubmenu";
import type { CopyOption } from "@/components/CopyOtherSubmenu";
import { IdIcon } from "@/components/icons/IdIcon";
import { TextInputDialog } from "@/components/TextInputDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SidebarActionsMenu } from "@/components/sidebar/SidebarActionsMenu";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  accountStorageKey,
  enteredUserRef,
  unknownUserMessage,
} from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { getAppRoutePath } from "@/lib/app-route";
import { formatTextChannelCliPath } from "@/lib/cli-path";
import { copyToClipboard } from "@/lib/clipboard";
import {
  addDmMember,
  dmChannelsAtom,
  findDmMembership,
  leaveDmChannel,
  updateDmChannelTitle,
} from "@/lib/dm-channels-store";
import { otherDmUserRef } from "@/lib/dm-display";
import type { GroupDmChannel } from "@/lib/dm-display";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type DmActionsMenuProps = {
  contextMenu?: ReturnType<typeof useContextActionsMenu>;
  dmChannel: DmChannel;
  name: string;
  onOpenSettings: (dmChannel: DmChannel) => void;
  className?: string;
  forceVisible?: boolean;
};

// The group as it was when the dialog opened, so that renaming fails rather
// than overwrites another admin's rename meanwhile
type DmDialog = {
  kind: "rename" | "add-member" | "leave";
  group: GroupDmChannel;
};

export function DmActionsMenu({
  contextMenu,
  dmChannel,
  name,
  onOpenSettings,
  className,
  forceVisible = false,
}: DmActionsMenuProps) {
  const [dialog, setDialog] = useState<DmDialog | null>(null);
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const role = useAtomValue(
    dmChannelsAtom,
    (state) => findDmMembership(state.memberships, dmChannel)?.role
  );
  const group = dmChannel.kind === "group" ? dmChannel : null;
  const dmIdOption: CopyOption = {
    label: "DM ID",
    value: dmChannel.id,
    successLabel: `Copied DM ID: ${dmChannel.id}`,
  };
  let mainCopyOption = dmIdOption;
  if (dmChannel.kind === "one_to_one") {
    const userId = accountStorageKey(otherDmUserRef(dmChannel, activeAccount));
    mainCopyOption = {
      label: "User ID",
      value: userId,
      successLabel: `Copied user ID: ${userId}`,
    };
  }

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
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            onOpenSettings(dmChannel);
          }}
        >
          <Settings className="size-4" />
          <span className="font-medium">{group ? "Group" : "DM"} Settings</span>
        </DropdownMenuItem>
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
            void copyToClipboard(
              mainCopyOption.value,
              mainCopyOption.successLabel
            );
          }}
        >
          <IdIcon className="size-4" />
          <span className="font-medium">Copy {mainCopyOption.label}</span>
        </DropdownMenuItem>
        <CopyOtherSubmenu
          options={[
            ...(group ? [] : [dmIdOption]),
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
          isIdentifier
          placeholder="user@runelink.chat"
          submitLabel="Add Member"
          pendingLabel="Adding..."
          onSubmit={(value) =>
            Option.match(enteredUserRef(value, activeAccount?.host), {
              onNone: () =>
                Effect.succeed('Enter the user as "name" or "name@host".'),
              onSome: (userRef) =>
                addDmMember(dialog.group, userRef).pipe(
                  Effect.as(null),
                  Effect.catchTags({
                    // The host doesn't say whether it is the user or the group,
                    // which it also hides from people who were removed
                    RunelinkNotFoundError: () =>
                      Effect.succeed(
                        unknownUserMessage(
                          [userRef],
                          [value],
                          activeAccount,
                          ", or you're no longer in this group"
                        )
                      ),
                  })
                ),
            })
          }
        />
      ) : null}
      {dialog?.kind === "leave" ? (
        <ConfirmDialog
          open
          onOpenChange={closeDialog}
          title="Leave Group?"
          description={`You will leave ${name} and remove it from your DMs. If you are its last member, the group will be deleted.`}
          confirmLabel="Leave Group"
          pendingLabel="Leaving..."
          failureTitle="Couldn't leave group"
          onConfirm={() => leaveDmChannel(dialog.group)}
        />
      ) : null}
    </>
  );
}
