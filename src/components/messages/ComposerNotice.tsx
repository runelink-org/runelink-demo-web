import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Says what the composer is writing, when it isn't just a message. */
export function ComposerNotice({
  children,
  cancelLabel,
  isCancelDisabled = false,
  onCancel,
}: {
  children: ReactNode;
  cancelLabel: string;
  isCancelDisabled?: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="mb-2 flex min-w-0 items-center gap-2 rounded-xl bg-muted/55 px-4 py-2 text-xs text-muted-foreground">
      {children}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="ml-auto size-6 shrink-0"
        aria-label={cancelLabel}
        disabled={isCancelDisabled}
        onClick={onCancel}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}
