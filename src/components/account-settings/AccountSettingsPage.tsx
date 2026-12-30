import { useAtomValue } from "@effect/atom-react";
import type { User, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { RotateCw, Trash2 } from "lucide-react";
import { useState } from "react";
import type { SubmitEvent } from "react";
import { LoginSections } from "@/components/account-settings/LoginSections";
import { DangerZone, DangerZoneAction } from "@/components/DangerZone";
import { DeleteAccountDialog } from "@/components/DeleteAccountDialog";
import { SettingsLayout } from "@/components/SettingsLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { loadLogins } from "@/lib/logins-store";
import { requestFailureMessage } from "@/lib/request-failure";
import { NotConnectedError } from "@/lib/runelink-session";
import { userRefKey } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { runOrToast } from "@/lib/toast-failure";
import { confirmLeaving } from "@/lib/use-app-navigation";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useUserName } from "@/lib/use-user-name";
import {
  fetchUserByRef,
  updateDisplayName,
  usersAtom,
} from "@/lib/users-store";
import { cn } from "@/lib/utils";

const MIN_RELOAD_MS = 500;
const RELOAD_TIMEOUT_MS = 10_000;

type AccountSettingsPageProps = {
  account: UserRef;
  onDone: () => void;
};

/** The active account's settings. It is mounted anew for each account. */
export function AccountSettingsPage({
  account,
  onDone,
}: AccountSettingsPageProps) {
  const user = useAtomValue(
    usersAtom,
    (state): User | undefined => state.userByRefKey[userRefKey(account)]
  );
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);

  return (
    <SettingsLayout
      noun="Account"
      title={useUserName(account)}
      action={<ReloadButton account={account} />}
      onBack={() => {
        confirmLeaving(onDone);
      }}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        {user ? <DisplayNameForm user={user} /> : null}
        <LoginSections account={account} />
        <DangerZone>
          <DangerZoneAction
            icon={Trash2}
            label="Delete Account"
            onClick={() => {
              setIsDeleteOpen(true);
            }}
          />
        </DangerZone>
        <DeleteAccountDialog
          account={isDeleteOpen ? account : null}
          onOpenChange={setIsDeleteOpen}
        />
      </div>
    </SettingsLayout>
  );
}

function ReloadButton({ account }: { account: UserRef }) {
  const isMounted = useIsMounted();
  const [isReloading, setIsReloading] = useState(false);

  function reload() {
    if (isReloading) return;
    setIsReloading(true);
    runOrToast(
      "Couldn't reload account settings",
      Effect.all(
        [
          loadLogins(),
          fetchUserByRef(account),
          // Long enough to see that it did something
          Effect.sleep(MIN_RELOAD_MS),
        ],
        { concurrency: "unbounded", discard: true }
      ).pipe(
        Effect.timeoutOrElse({
          duration: RELOAD_TIMEOUT_MS,
          orElse: () => Effect.fail(new NotConnectedError()),
        }),
        Effect.ensuring(
          Effect.sync(() => {
            if (isMounted()) setIsReloading(false);
          })
        )
      )
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="ml-auto size-9 shrink-0 rounded-full"
      aria-label="Reload account settings"
      aria-busy={isReloading}
      onClick={reload}
    >
      <RotateCw className={cn("size-4", isReloading && "animate-spin")} />
    </Button>
  );
}

function DisplayNameForm({ user }: { user: User }) {
  const isMounted = useIsMounted();
  const current = user.display_name ?? "";
  // The current name is shown until it is edited
  const [draft, setDraft] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const displayName = (draft ?? current).trim();
  const dirty = displayName !== current;

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving || !dirty) return;
    setIsSaving(true);
    setSaved(false);
    setError(null);
    await runPromise(
      updateDisplayName(user, displayName === "" ? null : displayName).pipe(
        Effect.match({
          onSuccess: () => {
            if (!isMounted()) return;
            setDraft(null);
            setSaved(true);
          },
          onFailure: (failure) => {
            if (isMounted()) setError(requestFailureMessage(failure));
          },
        })
      )
    ).finally(() => {
      if (isMounted()) setIsSaving(false);
    });
  }

  return (
    <section>
      <h2 className="text-base font-semibold text-foreground">Overview</h2>
      <form
        className="mt-5 space-y-6"
        onSubmit={(event) => {
          void save(event);
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="account-display-name">Display Name</Label>
          <Input
            id="account-display-name"
            value={draft ?? current}
            onChange={(event) => {
              setDraft(event.target.value);
              setSaved(false);
            }}
            placeholder={user.name}
            disabled={isSaving}
          />
        </div>
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={isSaving || !dirty}>
            {isSaving ? "Saving..." : "Save Changes"}
          </Button>
          {dirty ? (
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
            >
              Reset
            </Button>
          ) : null}
          {saved ? (
            <p role="status" className="text-sm text-muted-foreground">
              Changes saved.
            </p>
          ) : null}
        </div>
      </form>
      <UnsavedChangesDialog dirty={dirty} noun="account" />
    </section>
  );
}
