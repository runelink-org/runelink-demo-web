import type { ComponentProps, ComponentType, ReactNode } from "react";
import { NavigationLink } from "@/components/NavigationLink";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { unreadLabel } from "@/lib/read-positions-store";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { cn } from "@/lib/utils";

type SidebarRowProps = Omit<
  ComponentProps<typeof NavigationLink>,
  "className" | "children"
> & {
  menuTarget: ReturnType<typeof useContextActionsMenu>;
  label: string;
  subtitle?: string;
  isSelected: boolean;
  unreadCount: number;
  menu: ReactNode;
} &
  // A channel's small icon, or a DM channel's avatar
  (
    | { icon: ComponentType<{ className?: string }>; avatar?: never }
    | { avatar: ReactNode; icon?: never }
  );

/** A channel-like item of the sidebar, which links to it and has a menu. */
export function SidebarRow({
  menuTarget,
  icon: Icon,
  avatar,
  label,
  subtitle,
  isSelected,
  unreadCount,
  menu,
  ...linkProps
}: SidebarRowProps) {
  // The open channel is read as it's followed, so it shows none
  const isUnread = unreadCount > 0 && !isSelected;
  return (
    <div
      {...menuTarget.targetProps}
      className={cn(
        "group relative rounded-2xl border transition-colors",
        // `sidebarRowCutoutClassName` mirrors these backgrounds, so change
        // them together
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
          "h-auto w-full min-w-0 cursor-pointer justify-start rounded-2xl px-3 text-left transition-colors group-hover:pr-10 group-has-[[data-slot=dropdown-menu-trigger]:focus-visible]:pr-10 hover:bg-transparent dark:hover:bg-transparent",
          Icon ? "py-3" : "py-2",
          isSelected || isUnread
            ? "text-foreground dark:text-sidebar-foreground"
            : "text-sidebar-foreground/80 hover:text-sidebar-foreground"
        )}
      >
        <div
          className={cn(
            "flex min-w-0 gap-3",
            Icon ? "items-start" : "items-center"
          )}
        >
          {Icon ? (
            <Icon
              className={cn(
                "mt-0.5 size-4 shrink-0",
                isSelected
                  ? "text-primary/75 dark:text-sidebar-foreground/80"
                  : "text-sidebar-foreground/50"
              )}
            />
          ) : (
            avatar
          )}
          <div className="min-w-0 flex-1">
            <p
              className={cn(
                "truncate text-sm",
                isUnread ? "font-semibold" : "font-medium"
              )}
            >
              {label}
            </p>
            {subtitle === undefined ? null : (
              <p className="truncate text-xs font-normal text-sidebar-foreground/60">
                {subtitle}
              </p>
            )}
          </div>
          {isUnread ? (
            <>
              {/* Kept while the badge hides for the menu button */}
              <span className="sr-only">
                {`, ${unreadLabel(unreadCount)} unread`}
              </span>
              <Badge
                aria-hidden
                className="shrink-0 self-center tabular-nums group-hover:hidden group-has-[[data-slot=dropdown-menu-trigger]:focus-visible]:hidden"
              >
                {unreadLabel(unreadCount)}
              </Badge>
            </>
          ) : null}
        </div>
      </NavigationLink>
      {menu}
    </div>
  );
}
