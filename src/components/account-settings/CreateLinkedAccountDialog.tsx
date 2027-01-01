import * as Effect from "effect/Effect";
import { useState } from "react";
import { TextInputDialog } from "@/components/TextInputDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createLinkedAccount } from "@/lib/logins-store";

type CreateLinkedAccountDialogProps = {
  onClose: () => void;
};

export function CreateLinkedAccountDialog({
  onClose,
}: CreateLinkedAccountDialogProps) {
  const [displayName, setDisplayName] = useState("");

  return (
    <TextInputDialog
      onClose={onClose}
      title="Create Linked Account"
      label="Username"
      isIdentifier
      submitLabel="Create"
      pendingLabel="Creating..."
      onSubmit={(name) =>
        createLinkedAccount({
          name: name.trim(),
          display_name: displayName.trim() || null,
        }).pipe(Effect.as(null))
      }
    >
      {(isPending) => (
        <div className="space-y-2">
          <Label htmlFor="linked-account-display-name">Display Name</Label>
          <Input
            id="linked-account-display-name"
            value={displayName}
            onChange={(event) => {
              setDisplayName(event.target.value);
            }}
            placeholder="Optional"
            readOnly={isPending}
          />
        </div>
      )}
    </TextInputDialog>
  );
}
