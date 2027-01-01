import type { NewDmChannel, UserRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import * as Effect from "effect/Effect";
import { TextInputDialog } from "@/components/TextInputDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { unknownUserMessage } from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { newDmChannelFromForm, userEntries } from "@/lib/new-dm-channel";
import type { RequestEffect } from "@/lib/runelink-session";
import { findMissingUsers } from "@/lib/users-store";

type CreateDmDialogProps = {
  onClose: () => void;
  onCreateDm: (newDmChannel: NewDmChannel) => RequestEffect<void>;
};

// Why the DM channel couldn't start, once its host couldn't find a user
function whyNotFound(
  newDmChannel: NewDmChannel,
  entries: readonly string[],
  account: UserRef | null
): RequestEffect<string> {
  const missing =
    newDmChannel.kind === "group"
      ? findMissingUsers(newDmChannel.user_refs)
      : Effect.succeed([newDmChannel.user_ref]);
  return missing.pipe(
    Effect.map(([userRef, ...rest]) =>
      userRef === undefined
        ? "One of those users doesn't exist."
        : unknownUserMessage([userRef, ...rest], entries, account)
    )
  );
}

export function CreateDmDialog({ onClose, onCreateDm }: CreateDmDialogProps) {
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const [title, setTitle] = useState("");

  return (
    <TextInputDialog
      onClose={onClose}
      title="New Message"
      label="Users"
      isIdentifier
      placeholder="user@runelink.chat"
      submitLabel="Start"
      pendingLabel="Starting..."
      onSubmit={(users) => {
        const newDmChannel = newDmChannelFromForm(
          { users, title },
          activeAccount
        );
        return typeof newDmChannel === "string"
          ? Effect.succeed(newDmChannel)
          : onCreateDm(newDmChannel).pipe(
              Effect.as(null),
              // Only the users can be missing, as the DM channel is new
              Effect.catchTags({
                RunelinkNotFoundError: () =>
                  whyNotFound(newDmChannel, userEntries(users), activeAccount),
              })
            );
      }}
    >
      {(isPending, users) => {
        // Always shown, so the dialog doesn't shift, but only groups have one
        const isGroup = userEntries(users).length > 1;
        return (
          <div className="space-y-2">
            <Label
              htmlFor="dm-title"
              className={isGroup ? undefined : "opacity-50"}
            >
              Title (2+ users)
            </Label>
            <Input
              id="dm-title"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
              }}
              placeholder="Optional"
              // Keeps the not-allowed cursor while disabled
              className="disabled:pointer-events-auto"
              readOnly={isPending}
              disabled={!isGroup}
            />
          </div>
        );
      }}
    </TextInputDialog>
  );
}
