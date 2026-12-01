import { useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps } from "react";
import { createPortal } from "react-dom";
import { NavigationLink } from "@/components/NavigationLink";
import { cn } from "@/lib/utils";

type TooltipPosition = {
  top: number;
  left: number;
};

function positionBeside(element: HTMLElement | null): TooltipPosition | null {
  const rect = element?.getBoundingClientRect();
  if (!rect) return null;
  return { top: rect.top + rect.height / 2, left: rect.right + 12 };
}

/**
 * The tooltip beside a rail entry, which names it on hover or focus until
 * Escape is pressed. Hidden while `isSuppressed`, such as while the entry's
 * menu is open.
 */
function useRailTooltip(label: string, isSuppressed: boolean) {
  const ref = useRef<HTMLAnchorElement | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [position, setPosition] = useState<TooltipPosition | null>(null);

  useLayoutEffect(() => {
    if (!isVisible) return undefined;

    function updatePosition() {
      setPosition(positionBeside(ref.current));
    }

    // Escape dismisses it without moving focus
    function hideOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setIsVisible(false);
    }

    updatePosition();
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("keydown", hideOnEscape);
    return () => {
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("keydown", hideOnEscape);
    };
  }, [isVisible]);

  function show() {
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      setIsVisible(true);
    }
  }

  function hide() {
    setIsVisible(false);
  }

  const tooltip =
    isVisible && !isSuppressed && position
      ? createPortal(
          <div
            className="pointer-events-none fixed z-[100] rounded-xl border border-sidebar-border/80 bg-sidebar px-4 py-3 shadow-lg shadow-black/8"
            style={{
              top: position.top,
              left: position.left,
              transform: "translateY(-50%)",
            }}
          >
            <p className="whitespace-nowrap text-sm font-medium text-sidebar-foreground">
              {label}
            </p>
          </div>,
          document.body
        )
      : null;

  return {
    ref,
    targetProps: {
      onMouseEnter: show,
      onMouseLeave: hide,
      onFocus: show,
      onBlur: hide,
    },
    tooltip,
  };
}

type RailLinkProps = Omit<
  ComponentProps<typeof NavigationLink>,
  "ref" | "onNavigate"
> & {
  label: string;
  isSelected: boolean;
  onSelect: () => void;
  isTooltipSuppressed?: boolean;
};

/** An entry in the server rail, with its selection bar and tooltip. */
export function RailLink({
  label,
  href,
  isSelected,
  onSelect,
  isTooltipSuppressed = false,
  className,
  children,
  ...props
}: RailLinkProps) {
  const railTooltip = useRailTooltip(label, isTooltipSuppressed);

  return (
    <>
      <NavigationLink
        {...props}
        {...railTooltip.targetProps}
        ref={railTooltip.ref}
        href={href}
        className={cn(
          "group relative flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl border",
          isSelected
            ? "border-primary/30 bg-primary text-primary-foreground"
            : "border-sidebar-border bg-sidebar-accent text-sidebar-foreground hover:border-sidebar-foreground/35 hover:bg-sidebar-accent/80",
          className
        )}
        onNavigate={onSelect}
        aria-current={isSelected ? "location" : undefined}
        aria-label={label}
      >
        <span
          className="pointer-events-none absolute -left-2 top-1/2 h-6 w-1 -translate-y-1/2 rounded-full bg-primary opacity-0 transition-[height,opacity] group-hover:opacity-60 data-[selected=true]:h-8 data-[selected=true]:opacity-100"
          data-selected={isSelected}
        />
        {children}
      </NavigationLink>
      {railTooltip.tooltip}
    </>
  );
}
