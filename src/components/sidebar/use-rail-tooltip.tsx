import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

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
 * The tooltip beside a server rail entry, which names it on hover or focus
 * until Escape is pressed. Hidden while `isSuppressed`, such as while the
 * entry's menu is open.
 */
export function useRailTooltip<T extends HTMLElement>(
  label: string,
  isSuppressed = false
) {
  const ref = useRef<T | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [position, setPosition] = useState<TooltipPosition | null>(null);

  useEffect(() => {
    if (!isVisible) return undefined;

    function updatePosition() {
      const next = positionBeside(ref.current);
      if (next) setPosition(next);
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
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      return;
    }
    const next = positionBeside(ref.current);
    if (!next) return;
    setPosition(next);
    setIsVisible(true);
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
