import {
  MULTI_USE_INVITE_LIFETIME_DAYS,
  SINGLE_USE_INVITE_LIFETIME_DAYS,
} from "@runelink/sdk";
import type { NewServerInvite, ServerInvite, ServerRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { useState } from "react";
import type { SubmitEvent } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { enteredUserRef } from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { fromLocalInput, toLocalInput } from "@/lib/format-timestamp";
import { requestFailureMessage } from "@/lib/request-failure";
import { runPromise } from "@/lib/runtime";
import { createInvite, updateInvite } from "@/lib/server-access-store";
import { useIsMounted } from "@/lib/use-is-mounted";

const AUDIENCES = [
  { value: "one", label: "One Person" },
  { value: "user", label: "Specific User" },
  { value: "many", label: "Several People" },
] as const;
type Audience = (typeof AUDIENCES)[number]["value"];

const DAY = 24 * 60 * 60 * 1000;

function defaultExpiry(audience: Audience, openedAt: number): string {
  const days =
    audience === "many"
      ? MULTI_USE_INVITE_LIFETIME_DAYS
      : SINGLE_USE_INVITE_LIFETIME_DAYS;
  return toLocalInput(new Date(openedAt + days * DAY));
}

type InviteDialogProps = {
  serverRef: ServerRef;
  // The invite whose expiry changes, or null to create one
  invite: ServerInvite | null;
  onClose: () => void;
};

/** Creates an invite, or changes when one expires, while it is mounted. */
export function InviteDialog({
  serverRef,
  invite,
  onClose,
}: InviteDialogProps) {
  const isMounted = useIsMounted();
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const [openedAt] = useState(() => Date.now());
  const [audience, setAudience] = useState<Audience>(
    invite !== null && invite.max_uses !== 1 ? "many" : "one"
  );
  const [user, setUser] = useState("");
  const [maxUses, setMaxUses] = useState("");
  // Null until changed, so that it follows who the invite is for
  const [editedExpiry, setEditedExpiry] = useState<string | null>(
    invite?.expires_at == null
      ? null
      : toLocalInput(new Date(invite.expires_at))
  );
  const [isNever, setIsNever] = useState(
    invite !== null && invite.expires_at === null
  );
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const expiry = editedExpiry ?? defaultExpiry(audience, openedAt);

  // What to submit, or why it can't be
  function newInvite(expiresAt: string | null): NewServerInvite | string {
    switch (audience) {
      case "one": {
        return { max_uses: 1, expires_at: expiresAt };
      }
      case "user": {
        const userRef =
          activeAccount === null
            ? Option.none()
            : enteredUserRef(user, activeAccount.host);
        return Option.isNone(userRef)
          ? "Enter a user, such as user@runelink.chat."
          : { user_ref: userRef.value, expires_at: expiresAt };
      }
      case "many": {
        if (maxUses.trim() === "") return { expires_at: expiresAt };
        const uses = Number(maxUses);
        return Number.isInteger(uses) && uses > 0
          ? { max_uses: uses, expires_at: expiresAt }
          : "Enter how many people can join, or leave it empty.";
      }
    }
  }

  function submission() {
    const expiresAt = isNever ? null : fromLocalInput(expiry);
    if (expiresAt === undefined) return "Choose when it expires.";
    if (invite !== null) {
      return updateInvite(serverRef, invite.code, { expires_at: expiresAt });
    }
    const created = newInvite(expiresAt);
    return typeof created === "string"
      ? created
      : createInvite(serverRef, created);
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;
    const effect = submission();
    if (typeof effect === "string") {
      setError(effect);
      return;
    }
    setIsPending(true);
    setError(null);
    await runPromise(
      effect.pipe(
        Effect.match({
          onSuccess: () => {
            if (isMounted()) onClose();
          },
          onFailure: (failure) => {
            if (isMounted()) setError(requestFailureMessage(failure));
          },
        })
      )
    ).finally(() => {
      if (isMounted()) setIsPending(false);
    });
  }

  const pendingLabel = invite === null ? "Creating..." : "Saving...";
  const submitLabel = invite === null ? "Create Invite" : "Save";

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {invite === null ? "Create Invite" : "Change Expiration"}
            </AlertDialogTitle>
          </AlertDialogHeader>

          {invite === null ? (
            <div className="space-y-2">
              <Label id="invite-audience">Who can join with it</Label>
              <ToggleGroup
                aria-labelledby="invite-audience"
                className="w-full"
                value={[audience]}
                onValueChange={([next]) => {
                  const option = AUDIENCES.find((item) => item.value === next);
                  if (option) setAudience(option.value);
                }}
                disabled={isPending}
              >
                {AUDIENCES.map((option) => (
                  // The default padding is too wide for the dialog on phones
                  <ToggleGroupItem
                    key={option.value}
                    value={option.value}
                    className="px-1.5"
                  >
                    {option.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ) : null}

          {invite === null && audience === "user" ? (
            <div className="space-y-2">
              <Label htmlFor="invite-user">User</Label>
              <Input
                id="invite-user"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={user}
                onChange={(event) => {
                  setUser(event.target.value);
                }}
                placeholder="user@runelink.chat"
                readOnly={isPending}
                autoFocus
              />
            </div>
          ) : null}

          {invite === null && audience === "many" ? (
            <div className="space-y-2">
              <Label htmlFor="invite-max-uses">Limit</Label>
              <Input
                id="invite-max-uses"
                type="number"
                min={1}
                max={2_147_483_647}
                step={1}
                value={maxUses}
                onChange={(event) => {
                  setMaxUses(event.target.value);
                }}
                placeholder="Any number of people"
                readOnly={isPending}
              />
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="invite-expiry">Expires</Label>
              <Label className="font-normal text-muted-foreground">
                Never
                <Switch
                  size="sm"
                  checked={isNever}
                  onCheckedChange={setIsNever}
                  disabled={isPending}
                />
              </Label>
            </div>
            <Input
              id="invite-expiry"
              type="datetime-local"
              max="9999-12-31T00:00"
              value={isNever ? "" : expiry}
              onChange={(event) => {
                setEditedExpiry(event.target.value);
              }}
              readOnly={isPending}
              disabled={isNever}
            />
          </div>

          {error === null ? null : (
            <p className="text-sm text-destructive">{error}</p>
          )}

          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction type="submit" disabled={isPending}>
              {isPending ? pendingLabel : submitLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
