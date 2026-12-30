import type { UserRef, UserUpdate } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { useId, useState } from "react";
import type { ReactNode, SubmitEvent } from "react";
import { ProfileView } from "@/components/profiles/ProfileView";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { requestFailureMessage } from "@/lib/request-failure";
import type { RequestEffect } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { useIsMounted } from "@/lib/use-is-mounted";
import { cn } from "@/lib/utils";

// As hosts limit them, in characters rather than UTF-16 code units
const MAX_BIO_LENGTH = 500;

type Fields = { displayName: string; bio: string };

/** Edits a user's own profile, or what a server shows in place of it. */
export function ProfileForm({
  userRef,
  current,
  fallback,
  isBioLoaded = true,
  autoFocus = false,
  bioHint,
  onSave,
  onSaved,
  renderExtra,
}: {
  userRef: UserRef;
  current: Fields;
  // What shows in place of a field left empty
  fallback: Fields;
  isBioLoaded?: boolean;
  autoFocus?: boolean;
  bioHint?: string;
  onSave: (update: UserUpdate) => RequestEffect<unknown>;
  onSaved?: () => void;
  // Such as a dialog for unsaved changes
  renderExtra?: (dirty: boolean) => ReactNode;
}) {
  const id = useId();
  const isMounted = useIsMounted();
  // The current ones are shown until they are edited
  const [draft, setDraft] = useState<Partial<Fields>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const displayName = (draft.displayName ?? current.displayName).trim();
  const bio = (draft.bio ?? current.bio).trim();
  const update: UserUpdate = {
    ...(displayName !== current.displayName && {
      display_name: displayName === "" ? null : displayName,
    }),
    ...(bio !== current.bio && { bio: bio === "" ? null : bio }),
  };
  const dirty = Object.keys(update).length > 0;
  // oxlint-disable-next-line typescript/no-misused-spread -- Hosts count characters by code point.
  const bioLength = [...bio].length;
  const isBioTooLong = bioLength > MAX_BIO_LENGTH;

  function edit(fields: Partial<Fields>) {
    setDraft((previous) => ({ ...previous, ...fields }));
    setSaved(false);
  }

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving || !dirty || isBioTooLong) return;
    setIsSaving(true);
    setSaved(false);
    setError(null);
    await runPromise(
      onSave(update).pipe(
        Effect.match({
          onSuccess: () => {
            if (!isMounted()) return;
            setDraft({});
            setSaved(true);
            onSaved?.();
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
    <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_18.75rem]">
      <form
        className="min-w-0 space-y-6"
        onSubmit={(event) => {
          void save(event);
        }}
      >
        <div className="space-y-2">
          <Label htmlFor={`${id}-display-name`}>Display Name</Label>
          <Input
            id={`${id}-display-name`}
            value={draft.displayName ?? current.displayName}
            onChange={(event) => {
              edit({ displayName: event.target.value });
            }}
            placeholder={fallback.displayName}
            autoFocus={autoFocus}
            disabled={isSaving}
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`${id}-bio`}>Bio</Label>
            <span
              className={cn(
                "text-xs text-muted-foreground tabular-nums",
                isBioTooLong && "text-destructive"
              )}
            >
              {bioLength}/{MAX_BIO_LENGTH}
            </span>
          </div>
          <Textarea
            id={`${id}-bio`}
            value={draft.bio ?? current.bio}
            onChange={(event) => {
              edit({ bio: event.target.value });
            }}
            placeholder={fallback.bio}
            aria-invalid={isBioTooLong}
            aria-describedby={
              bioHint === undefined ? undefined : `${id}-bio-hint`
            }
            disabled={isSaving || !isBioLoaded}
            className="max-h-60 min-h-28"
          />
          {bioHint === undefined ? null : (
            <p id={`${id}-bio-hint`} className="text-xs text-muted-foreground">
              {bioHint}
            </p>
          )}
        </div>
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={isSaving || !dirty || isBioTooLong}>
            {isSaving ? "Saving..." : "Save Changes"}
          </Button>
          {dirty ? (
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={() => {
                setDraft({});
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
      <div className="h-fit max-w-75 overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 max-md:hidden">
        <ProfileView
          userRef={userRef}
          name={displayName || fallback.displayName}
          showsPresence
        >
          <p className="mt-3 line-clamp-6 text-sm break-words whitespace-pre-wrap empty:hidden">
            {bio || fallback.bio}
          </p>
        </ProfileView>
      </div>
      {renderExtra?.(dirty)}
    </div>
  );
}
