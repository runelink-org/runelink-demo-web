import { Ellipsis } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { cn } from "@/lib/utils";

type SidebarActionsMenuProps = {
  contextMenu?: ReturnType<typeof useContextActionsMenu>;
  // What the menu is for, such as a channel's title
  label: string;
  className?: string;
  contentClassName: string;
  forceVisible?: boolean;
  finalFocus?: ComponentProps<typeof DropdownMenuContent>["finalFocus"];
  children: ReactNode;
};

/** The menu of a sidebar item, opened from its ellipsis or by context menu. */
export function SidebarActionsMenu({
  contextMenu,
  label,
  className,
  contentClassName,
  forceVisible = false,
  finalFocus,
  children,
}: SidebarActionsMenuProps) {
  return (
    <DropdownMenu {...contextMenu?.menuProps}>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className={cn(
              "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-sidebar-foreground/55 transition",
              forceVisible
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100",
              "hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
              className
            )}
            aria-label={`Open ${label} menu`}
          />
        }
      >
        <Ellipsis className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        anchor={contextMenu?.anchor}
        align={contextMenu?.anchor ? "start" : "end"}
        side="bottom"
        sideOffset={contextMenu?.anchor ? 0 : 8}
        className={contentClassName}
        finalFocus={finalFocus}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
