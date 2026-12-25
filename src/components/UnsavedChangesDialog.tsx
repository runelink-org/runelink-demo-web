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
import { useCallback, useState } from "react";
import { useLeaveGuard } from "@/lib/use-app-navigation";

type UnsavedChangesDialogProps = {
  dirty: boolean;
  noun: string;
};

/** Asks before the user leaves a page with unsaved changes by any route. */
export function UnsavedChangesDialog({
  dirty,
  noun,
}: UnsavedChangesDialogProps) {
  // How the user is leaving, while they're asked whether to discard changes
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const askToDiscard = useCallback((leave: () => void) => {
    setPendingLeave(() => leave);
  }, []);
  useLeaveGuard(dirty ? askToDiscard : null);

  return (
    <AlertDialog
      open={pendingLeave !== null}
      onOpenChange={(open) => {
        if (!open) setPendingLeave(null);
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Unsaved Changes</AlertDialogTitle>
          <AlertDialogDescription>
            You have unsaved changes to this {noun}. Discard them and leave?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Go Back</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              pendingLeave?.();
              // Leaving can take a moment, such as to log out
              setPendingLeave(null);
            }}
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
