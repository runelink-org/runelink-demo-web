import { useAtomValue } from "@effect/atom-react";
import type { ServerRef, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { ProfileForm } from "@/components/profiles/ProfileForm";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchServerProfile, updateServerProfile } from "@/lib/profiles-store";
import { useUserBio } from "@/lib/use-bio";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import { userName, usersAtom } from "@/lib/users-store";

/** Edits how a server shows the active account. */
export function EditServerProfileDialog({
  account,
  serverRef,
  onClose,
}: {
  account: UserRef;
  serverRef: ServerRef;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<{
    displayName: string;
    bio: string;
  } | null>(null);
  // Not the server's, which this edits
  const accountName = useAtomValue(usersAtom, ({ userByRefKey }) =>
    userName(userByRefKey, account)
  );
  const { bio: accountBio } = useUserBio(account);

  // Once, as reloading it would change what is being edited
  const error = useLoadWhileConnected(() =>
    Effect.gen(function* () {
      if (loaded !== null) return;
      const profile = yield* fetchServerProfile(serverRef, account);
      setLoaded({
        displayName: profile?.display_name ?? "",
        bio: profile?.bio ?? "",
      });
    })
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[calc(var(--app-height)-2rem)] gap-5 overflow-y-auto sm:max-w-md md:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Edit Server Profile</DialogTitle>
        </DialogHeader>
        {loaded === null ? (
          <p
            role={error === null ? undefined : "alert"}
            className={
              error === null
                ? "text-sm text-muted-foreground"
                : "text-sm text-destructive"
            }
          >
            {error ?? "Loading..."}
          </p>
        ) : (
          <ProfileForm
            autoFocus
            userRef={account}
            current={loaded}
            fallback={{ displayName: accountName, bio: accountBio ?? "" }}
            onSave={(update) => updateServerProfile(serverRef, account, update)}
            onSaved={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
