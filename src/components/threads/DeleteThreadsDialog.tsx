import { threadTitle } from "@runelink/sdk";
import type { ServerThread } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { toast } from "sonner";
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
import { runPromise } from "@/lib/runtime";
import { deleteThread, forEachThread } from "@/lib/threads-store";
import { toastThreadFailures } from "@/lib/toast-failure";

type DeleteThreadsDialogProps = {
  // The threads to delete, or none while closed
  threads: readonly ServerThread[] | null;
  onOpenChange: (open: boolean) => void;
  onDeleted?: (threads: readonly ServerThread[]) => void;
  // Whether they're posts
  isPost?: boolean;
};

export function DeleteThreadsDialog({
  threads,
  onOpenChange,
  onDeleted,
  isPost = false,
}: DeleteThreadsDialogProps) {
  const noun = isPost ? "Post" : "Thread";
  const [one, many] = [noun.toLowerCase(), `${noun.toLowerCase()}s`];
  const [error, setError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const count = threads?.length ?? 0;
  const label = count === 1 ? `Delete ${noun}` : `Delete ${noun}s (${count})`;

  async function handleConfirm() {
    if (threads === null) return;
    setIsDeleting(true);
    setError(null);
    await runPromise(
      // Those deleted are already gone if it's tried again
      forEachThread(threads, deleteThread).pipe(
        Effect.tap((failures) =>
          Effect.sync(() => {
            const reason = toastThreadFailures("delete", one, failures, count);
            if (reason !== null) {
              setError(reason);
              return;
            }
            const [only] = threads;
            toast.success(
              count === 1 && only !== undefined
                ? `Deleted ${one}: ${threadTitle(only)}`
                : `Deleted ${count} ${many}.`
            );
            onOpenChange(false);
            onDeleted?.(threads);
          })
        )
      )
    ).finally(() => {
      setIsDeleting(false);
    });
  }

  return (
    <AlertDialog
      open={threads !== null}
      onOpenChange={(open) => {
        if (!open && !isDeleting) {
          setError(null);
          onOpenChange(false);
        }
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{label}?</AlertDialogTitle>
          <AlertDialogDescription>
            {count === 1
              ? `This will delete the ${one} and its messages.`
              : `This will delete ${count} ${many} and their messages.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error != null && error !== "" ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="destructive"
            disabled={isDeleting}
            onClick={() => {
              void handleConfirm();
            }}
          >
            {isDeleting ? "Deleting..." : label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
