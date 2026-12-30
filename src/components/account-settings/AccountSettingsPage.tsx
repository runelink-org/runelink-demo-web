import { useAtomValue } from "@effect/atom-react";
import type { User, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { RotateCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { LoginSections } from "@/components/account-settings/LoginSections";
import { DangerZone, DangerZoneAction } from "@/components/DangerZone";
import { DeleteAccountDialog } from "@/components/DeleteAccountDialog";
import { ProfileForm } from "@/components/profiles/ProfileForm";
import { SettingsLayout } from "@/components/SettingsLayout";
import { Button } from "@/components/ui/button";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { loadLogins } from "@/lib/logins-store";
import { fetchUserBio, updateUserProfile } from "@/lib/profiles-store";
import { NotConnectedError } from "@/lib/runelink-session";
import { userRefKey } from "@/lib/runelink-store-utils";
import { runOrToast } from "@/lib/toast-failure";
import { confirmLeaving } from "@/lib/use-app-navigation";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useUserName } from "@/lib/use-user-name";
import { useUserBio } from "@/lib/use-bio";
import { usersAtom } from "@/lib/users-store";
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
        {user ? <ProfileSection user={user} /> : null}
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
          fetchUserBio(account),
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

function ProfileSection({ user }: { user: User }) {
  const { bio, error } = useUserBio(user);
  return (
    <section>
      <h2 className="mb-5 text-base font-semibold text-foreground">Profile</h2>
      <ProfileForm
        userRef={user}
        current={{ displayName: user.display_name ?? "", bio: bio ?? "" }}
        fallback={{ displayName: user.name, bio: "" }}
        isBioLoaded={bio !== undefined}
        bioHint={
          bio === undefined && error !== null
            ? `Couldn't load your bio. ${error}`
            : "Anyone can see your bio."
        }
        onSave={(update) => updateUserProfile(user, update)}
        renderExtra={(dirty) => (
          <UnsavedChangesDialog dirty={dirty} noun="account" />
        )}
      />
    </section>
  );
}
