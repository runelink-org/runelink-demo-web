import type { CreatedApiToken } from "@runelink/sdk";
import { Copy } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyToClipboard } from "@/lib/clipboard";

type CreatedApiTokenDialogProps = {
  created: CreatedApiToken;
  onClose: () => void;
};

/** Shows a new token, which can't be shown again. */
export function CreatedApiTokenDialog({
  created,
  onClose,
}: CreatedApiTokenDialogProps) {
  return (
    // Only closed with its button, so that Escape can't lose the token
    <AlertDialog open>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            {created.login.name}
          </AlertDialogTitle>
          <AlertDialogDescription>
            Copy this token now. It won&apos;t be shown again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex gap-2">
          <Input
            value={created.token}
            readOnly
            aria-label="Token"
            className="font-mono"
            onFocus={(event) => {
              event.target.select();
            }}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void copyToClipboard(created.token, "Token copied.");
            }}
          >
            <Copy />
            Copy
          </Button>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel className="col-span-full" onClick={onClose}>
            Done
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
