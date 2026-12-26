import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** The last section of a settings page, with `DangerZoneAction`s. */
export function DangerZone({ children }: { children: ReactNode }) {
  return (
    <section>
      <h2 className="text-base font-semibold text-destructive">Danger Zone</h2>
      <div className="mt-5 divide-y divide-destructive/15 overflow-hidden rounded-2xl border border-destructive/20 bg-destructive/5">
        {children}
      </div>
    </section>
  );
}

export function DangerZoneAction({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-4 sm:px-5">
      <p className="text-sm font-medium text-destructive">{label}</p>
      <Button
        type="button"
        variant="destructive"
        className="shrink-0"
        disabled={disabled}
        onClick={onClick}
      >
        <Icon className="size-4" />
        {label}
      </Button>
    </div>
  );
}
