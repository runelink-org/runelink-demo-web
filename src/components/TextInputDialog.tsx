import { useState } from "react";
import type { ReactNode, SubmitEvent } from "react";
import * as Effect from "effect/Effect";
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
import { requestFailureMessage } from "@/lib/request-failure";
import type { RequestEffect } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { useIsMounted } from "@/lib/use-is-mounted";

type TextInputDialogProps = {
  onClose: () => void;
  title: string;
  label: string;
  // Hides the value, which password managers can offer to save
  isNewPassword?: boolean;
  // Keeps mobile keyboards from capitalizing or correcting the value, such as
  // a username
  isIdentifier?: boolean;
  initialValue?: string;
  placeholder?: string;
  submitLabel: string;
  pendingLabel: string;
  // Submits the value, or returns why it can't be submitted
  onSubmit: (value: string) => RequestEffect<string | null>;
  // More fields, below the value
  children?: (isPending: boolean, value: string) => ReactNode;
};

/**
 * A dialog that asks for a value, such as a DM group's title. It is shown
 * while it is mounted.
 */
export function TextInputDialog({
  onClose,
  title,
  label,
  isNewPassword = false,
  isIdentifier = false,
  initialValue = "",
  placeholder,
  submitLabel,
  pendingLabel,
  onSubmit,
  children,
}: TextInputDialogProps) {
  const isMounted = useIsMounted();
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;
    setIsPending(true);
    setError(null);
    await runPromise(
      onSubmit(value).pipe(
        Effect.match({
          onSuccess: (invalid) => {
            if (!isMounted()) return;
            if (invalid === null) onClose();
            else setError(invalid);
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

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent size="sm">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
          </AlertDialogHeader>

          <div className="space-y-2">
            <Label htmlFor="text-input-dialog-value">{label}</Label>
            <Input
              id="text-input-dialog-value"
              {...(isNewPassword && {
                type: "password",
                autoComplete: "new-password",
              })}
              {...(isIdentifier && {
                autoCapitalize: "none",
                autoCorrect: "off",
                spellCheck: false,
              })}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
              }}
              placeholder={placeholder}
              // Not disabled, which would drop focus and the caret
              readOnly={isPending}
              autoFocus
            />
          </div>

          {children?.(isPending, value)}

          {error != null && error !== "" ? (
            <p className="text-sm text-destructive">{error}</p>
          ) : null}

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
