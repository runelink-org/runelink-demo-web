import { useState } from "react";
import * as Effect from "effect/Effect";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { RequestEffect } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { toastFailure } from "@/lib/toast-failure";

type LeaveDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  // Such as "Leave Server"
  confirmLabel: string;
  // Such as "Couldn't leave server"
  failureTitle: string;
  onLeave: () => RequestEffect<void>;
};

/** Confirms leaving a server or group. */
export function LeaveDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  failureTitle,
  onLeave,
}: LeaveDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);

  async function handleConfirm() {
    setIsLeaving(true);
    setError(null);
    await runPromise(
      onLeave().pipe(
        Effect.match({
          onSuccess: () => {
            onOpenChange(false);
          },
          onFailure: (failure) => {
            setError(toastFailure(failureTitle, failure));
          },
        })
      )
    ).finally(() => {
      setIsLeaving(false);
    });
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isLeaving) {
          setError(null);
          onOpenChange(false);
        }
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>

        {error != null && error !== "" ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : null}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={isLeaving}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="destructive"
            disabled={isLeaving}
            onClick={() => {
              void handleConfirm();
            }}
          >
            {isLeaving ? "Leaving..." : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
