import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

export function SettingsLayout({
  title,
  noun,
  action,
  onBack,
  children,
}: {
  // None while it loads
  title?: string;
  noun: string;
  action?: ReactNode;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-ml-2 size-9 shrink-0 rounded-full"
            onClick={onBack}
            aria-label={`Back from ${noun.toLowerCase()} settings`}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="min-w-0 truncate text-xl font-semibold text-foreground">
            <span className="font-medium text-muted-foreground">
              {noun} Settings
            </span>
            {title === undefined ? null : (
              <>
                <span className="px-2 text-muted-foreground">/</span>
                <span>{title}</span>
              </>
            )}
          </h1>
          {action}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-5 sm:px-6">
        {children}
      </div>
    </section>
  );
}
