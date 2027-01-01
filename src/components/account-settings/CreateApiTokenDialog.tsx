import type { CreatedApiToken } from "@runelink/sdk";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { TextInputDialog } from "@/components/TextInputDialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createApiToken } from "@/lib/logins-store";

const NEVER = "never";
const EXPIRATIONS = [
  { value: NEVER, label: "Never" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
];

type CreateApiTokenDialogProps = {
  onClose: () => void;
  onCreated: (created: CreatedApiToken) => void;
};

export function CreateApiTokenDialog({
  onClose,
  onCreated,
}: CreateApiTokenDialogProps) {
  // In days
  const [expiration, setExpiration] = useState(NEVER);

  return (
    <TextInputDialog
      onClose={onClose}
      title="Create Token"
      label="Name"
      isIdentifier
      submitLabel="Create"
      pendingLabel="Creating..."
      onSubmit={(name) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          const created = yield* createApiToken({
            name: name.trim(),
            expires_at:
              expiration === NEVER
                ? null
                : DateTime.formatIso(
                    DateTime.add(now, { days: Number(expiration) })
                  ),
          });
          onCreated(created);
          return null;
        })
      }
    >
      {(isPending) => (
        <div className="space-y-2">
          <Label htmlFor="token-expiration">Expires</Label>
          <Select
            items={EXPIRATIONS}
            value={expiration}
            onValueChange={(value) => {
              setExpiration(value ?? NEVER);
            }}
            disabled={isPending}
          >
            <SelectTrigger id="token-expiration" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EXPIRATIONS.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </TextInputDialog>
  );
}
