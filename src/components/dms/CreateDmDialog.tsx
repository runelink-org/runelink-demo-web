import type { NewDmChannel } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import * as Effect from "effect/Effect";
import { TextInputDialog } from "@/components/TextInputDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { newDmChannelFromForm } from "@/lib/new-dm-channel";
import { UNKNOWN_USER_MESSAGE } from "@/lib/request-failure";
import type { RequestEffect } from "@/lib/runelink-session";

type CreateDmDialogProps = {
  onClose: () => void;
  onCreateDm: (newDmChannel: NewDmChannel) => RequestEffect<void>;
};

export function CreateDmDialog({ onClose, onCreateDm }: CreateDmDialogProps) {
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const [isGroup, setIsGroup] = useState(false);
  const [title, setTitle] = useState("");

  return (
    <TextInputDialog
      onClose={onClose}
      title="New Message"
      label={isGroup ? "Users" : "User"}
      placeholder="user@runelink.chat"
      submitLabel="Start"
      pendingLabel="Starting..."
      onSubmit={(users) => {
        const newDmChannel = newDmChannelFromForm(
          { users, isGroup, title },
          activeAccount
        );
        return typeof newDmChannel === "string"
          ? Effect.succeed(newDmChannel)
          : onCreateDm(newDmChannel).pipe(
              Effect.as(null),
              // Only the users can be missing, as the DM channel is new
              Effect.catchTags({
                RunelinkNotFoundError: () =>
                  Effect.succeed(
                    newDmChannel.kind === "group" &&
                      newDmChannel.user_refs.length > 1
                      ? "One of those users doesn't exist."
                      : UNKNOWN_USER_MESSAGE
                  ),
              })
            );
      }}
    >
      {(isPending) => (
        <>
          <div className="flex items-center gap-3">
            <Switch
              id="dm-group"
              checked={isGroup}
              onCheckedChange={setIsGroup}
              disabled={isPending}
            />
            <Label htmlFor="dm-group">Group</Label>
          </div>

          {isGroup ? (
            <div className="space-y-2">
              <Label htmlFor="dm-title">Title</Label>
              <Input
                id="dm-title"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                }}
                placeholder="Optional"
                disabled={isPending}
              />
            </div>
          ) : null}
        </>
      )}
    </TextInputDialog>
  );
}
