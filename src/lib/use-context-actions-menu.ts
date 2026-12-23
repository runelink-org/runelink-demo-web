import { useEffect, useRef, useState } from "react";
import type {
  ButtonHTMLAttributes,
  ComponentProps,
  HTMLAttributes,
  SyntheticEvent,
} from "react";
import type { DropdownMenu } from "@/components/ui/dropdown-menu";

function isInsideTarget(event: SyntheticEvent<HTMLElement>): boolean {
  return (
    event.target instanceof Node && event.currentTarget.contains(event.target)
  );
}

export type ContextMenuAnchor = {
  getBoundingClientRect: () => DOMRect;
  side?: "top" | "bottom";
  // Set for a menu opened from a button rather than a point
  align?: "end";
};

export function useContextActionsMenu(moveThreshold = 10) {
  const [menuOpen, setMenuOpen] = useState(false);
  // So that a list's rows can leave their menus unmounted until they're used.
  // It stays set, since a menu may own a dialog that outlives it.
  const [hasOpenedMenu, setHasOpenedMenu] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<ContextMenuAnchor>();
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const touchStart = useRef<{ x: number; y: number }>(undefined);
  const didLongPress = useRef(false);
  // A press on the menu's button closes it as a press outside it, so the
  // press's click must not open it again.
  const wasOpenOnPress = useRef(false);

  function cancelLongPress() {
    clearTimeout(longPressTimer.current);
    touchStart.current = undefined;
  }

  useEffect(
    () => () => {
      clearTimeout(longPressTimer.current);
    },
    []
  );

  function openMenu(anchor: ContextMenuAnchor) {
    setMenuAnchor(anchor);
    setMenuOpen(true);
    setHasOpenedMenu(true);
  }

  function openMenuAt(x: number, y: number) {
    const point = new DOMRect(x, y, 0, 0);
    openMenu({ getBoundingClientRect: () => point });
  }

  function openMenuAbove(element: HTMLElement) {
    openMenu({
      getBoundingClientRect: () => element.getBoundingClientRect(),
      side: "top",
    });
  }

  // For a button that opens the menu below it
  const buttonProps: ButtonHTMLAttributes<HTMLButtonElement> = {
    "aria-haspopup": "menu",
    "aria-expanded": menuOpen,
    // Before the menu's own listener closes it
    onPointerDownCapture: () => {
      wasOpenOnPress.current = menuOpen;
    },
    onClick: (event) => {
      const wasOpen = wasOpenOnPress.current;
      wasOpenOnPress.current = false;
      // A press that ends elsewhere leaves it set, so keys ignore it
      if (wasOpen && event.detail !== 0) return;
      const element = event.currentTarget;
      openMenu({
        getBoundingClientRect: () => element.getBoundingClientRect(),
        align: "end",
      });
    },
  };

  const menuProps: ComponentProps<typeof DropdownMenu> = {
    modal: false,
    open: menuOpen,
    onOpenChange: (open, details) => {
      // Pointer-opened menus must not close when leaving the ellipsis trigger.
      if (details.reason === "trigger-hover") return;
      if (open) setMenuAnchor(undefined);
      setMenuOpen(open);
    },
  };
  const targetProps: HTMLAttributes<HTMLElement> = {
    onContextMenu: (event) => {
      if (!isInsideTarget(event)) return;
      event.preventDefault();
      event.stopPropagation();
      cancelLongPress();
      openMenuAt(event.clientX, event.clientY);
    },
    // On capture, since a nested target stops the event
    onTouchStartCapture: () => {
      didLongPress.current = false;
    },
    onTouchStart: (event) => {
      if (!isInsideTarget(event)) return;
      event.stopPropagation();
      cancelLongPress();
      if (event.touches.length !== 1) return;
      const x = event.touches[0].clientX;
      const y = event.touches[0].clientY;
      touchStart.current = { x, y };
      longPressTimer.current = setTimeout(() => {
        didLongPress.current = true;
        openMenuAt(x, y);
      }, 500);
    },
    onTouchMove: (event) => {
      const start = touchStart.current;
      if (!start) return;
      const { 0: touch } = event.touches;
      if (
        event.touches.length !== 1 ||
        Math.hypot(touch.clientX - start.x, touch.clientY - start.y) >=
          moveThreshold
      ) {
        cancelLongPress();
      }
    },
    onPointerMove: (event) => {
      // A long press that opened a menu must not turn into dragging its row.
      if (menuOpen && isInsideTarget(event)) event.stopPropagation();
    },
    onTouchEnd: cancelLongPress,
    onTouchCancel: cancelLongPress,
    onClickCapture: (event) => {
      if (!didLongPress.current) return;
      didLongPress.current = false;
      if (isInsideTarget(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    style: { WebkitTouchCallout: "none" },
  };
  return {
    menuProps,
    targetProps,
    anchor: menuAnchor,
    side: menuAnchor?.side ?? "bottom",
    hasOpenedMenu,
    openMenuAbove,
    buttonProps,
    closeMenu: () => {
      setMenuOpen(false);
    },
  };
}
