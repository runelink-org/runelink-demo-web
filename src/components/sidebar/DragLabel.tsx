import type { Ref } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/**
 * The title of an item dragged by touch, by default above the finger, which
 * covers the item. It's out of sight until `useListDrag` first places it.
 */
export function DragLabel({
  ref,
  title,
  className,
}: {
  ref: Ref<HTMLDivElement>;
  title: string | undefined;
  className?: string;
}) {
  return createPortal(
    <div
      ref={ref}
      aria-hidden
      className={cn(
        "pointer-events-none fixed top-0 z-50 max-w-48 -translate-x-1/2 -translate-y-[calc(100%+1.5rem)] truncate rounded-xl bg-popover px-3 py-2 text-sm font-medium text-popover-foreground shadow-md ring-1 ring-foreground/10",
        className
      )}
    >
      {title}
    </div>,
    document.body
  );
}
