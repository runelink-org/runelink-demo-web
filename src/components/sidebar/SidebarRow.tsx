import type { ComponentProps, ComponentType, ReactNode } from "react";
import { NavigationLink } from "@/components/NavigationLink";
import { buttonVariants } from "@/components/ui/button-variants";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { cn } from "@/lib/utils";

type SidebarRowProps = Omit<
  ComponentProps<typeof NavigationLink>,
  "className" | "children"
> & {
  menuTarget: ReturnType<typeof useContextActionsMenu>;
  icon: ComponentType<{ className?: string }>;
  label: string;
  isSelected: boolean;
  menu: ReactNode;
};

/** A channel-like item of the sidebar, which links to it and has a menu. */
export function SidebarRow({
  menuTarget,
  icon: Icon,
  label,
  isSelected,
  menu,
  ...linkProps
}: SidebarRowProps) {
  return (
    <div
      {...menuTarget.targetProps}
      className={cn(
        "group relative rounded-2xl border transition-colors",
        isSelected
          ? "border-sidebar-border/70 bg-primary/12 shadow-sm dark:border-sidebar-border dark:bg-muted"
          : "border-transparent hover:bg-primary/6 dark:hover:bg-muted/60"
      )}
    >
      <NavigationLink
        {...linkProps}
        aria-current={isSelected ? "page" : undefined}
        className={cn(
          buttonVariants({ variant: "ghost" }),
          "h-auto w-full min-w-0 cursor-pointer justify-start rounded-2xl px-3 py-3 text-left transition-colors group-hover:pr-10 group-has-[[data-slot=dropdown-menu-trigger]:focus-visible]:pr-10 hover:bg-transparent dark:hover:bg-transparent",
          isSelected
            ? "text-foreground dark:text-sidebar-foreground"
            : "text-sidebar-foreground/80 hover:text-sidebar-foreground"
        )}
      >
        <div className="flex min-w-0 items-start gap-3">
          <Icon
            className={cn(
              "mt-0.5 size-4 shrink-0",
              isSelected
                ? "text-primary/75 dark:text-sidebar-foreground/80"
                : "text-sidebar-foreground/50"
            )}
          />
          <p className="min-w-0 truncate text-sm font-medium">{label}</p>
        </div>
      </NavigationLink>
      {menu}
    </div>
  );
}
