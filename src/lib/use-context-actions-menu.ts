import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ButtonHTMLAttributes,
  ComponentProps,
  HTMLAttributes,
  RefCallback,
  SyntheticEvent,
} from "react";
import type { DropdownMenu } from "@/components/ui/dropdown-menu";

// How far a touch moves before it's no longer a press in place
const TOUCH_MOVE_THRESHOLD_PX = 10;

type Point = { x: number; y: number };

function hasMoved(from: Point, to: { clientX: number; clientY: number }) {
  return (
    Math.hypot(to.clientX - from.x, to.clientY - from.y) >=
    TOUCH_MOVE_THRESHOLD_PX
  );
}

/** False for events of dialogs and menus opened from the element, which React
 * also passes on. */
export function isInsideTarget(event: SyntheticEvent<HTMLElement>): boolean {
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

/**
 * A menu opened by right click or long press. With `isDraggable`, moving a touch
 * after its long press closes the menu, for an ancestor to drag the target. Until
 * then, the touch's `pointermove` events are kept from the ancestors.
 */
export function useContextActionsMenu({ isDraggable = false } = {}) {
  const [menuOpen, setMenuOpen] = useState(false);
  // So that a list's rows can leave their menus unmounted until they're used.
  // It stays set, since a menu may own a dialog that outlives it.
  const [hasOpenedMenu, setHasOpenedMenu] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<ContextMenuAnchor>();
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const touchStart = useRef<Point>(undefined);
  // Where the touch last was, up to its long press
  const pressPoint = useRef<Point>({ x: 0, y: 0 });
  const didLongPress = useRef(false);
  const closedByDrag = useRef(false);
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

  // Keeps the browser from scrolling with a touch that may drag the target.
  // React's own touchmove listeners are passive, so they can't.
  const dragRef: RefCallback<HTMLElement> = useCallback((element) => {
    if (!element) return undefined;
    const preventScroll = (event: TouchEvent) => {
      if (didLongPress.current && event.cancelable) event.preventDefault();
    };
    element.addEventListener("touchmove", preventScroll, { passive: false });
    return () => {
      element.removeEventListener("touchmove", preventScroll);
    };
  }, []);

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
      closedByDrag.current = false;
      if (open) setMenuAnchor(undefined);
      setMenuOpen(open);
    },
  };
  const targetProps: HTMLAttributes<HTMLElement> & {
    ref?: RefCallback<HTMLElement>;
  } = {
    ref: isDraggable ? dragRef : undefined,
    onContextMenu: (event) => {
      if (!isInsideTarget(event)) return;
      event.preventDefault();
      event.stopPropagation();
      // Some browsers send this for a long press, before the timer ends
      if (isDraggable && touchStart.current) didLongPress.current = true;
      cancelLongPress();
      openMenuAt(event.clientX, event.clientY);
    },
    // On capture, since a nested target stops the event
    onTouchStartCapture: (event) => {
      // A second finger on the target leaves the first one's drag alone
      const { currentTarget } = event;
      const touched = Array.from(event.touches, (touch) => touch.target);
      const onTarget = touched.filter(
        (node) => node instanceof Node && currentTarget.contains(node)
      );
      if (onTarget.length <= 1) didLongPress.current = false;
    },
    onTouchStart: (event) => {
      if (!isInsideTarget(event)) return;
      event.stopPropagation();
      cancelLongPress();
      if (event.touches.length !== 1) return;
      const x = event.touches[0].clientX;
      const y = event.touches[0].clientY;
      touchStart.current = { x, y };
      pressPoint.current = { x, y };
      longPressTimer.current = setTimeout(() => {
        didLongPress.current = true;
        openMenuAt(x, y);
      }, 500);
    },
    onTouchMove: (event) => {
      const start = touchStart.current;
      if (!start) return;
      if (event.touches.length !== 1 || hasMoved(start, event.touches[0])) {
        cancelLongPress();
      }
    },
    onPointerMove: (event) => {
      if (!isDraggable || !isInsideTarget(event)) return;
      const isTouch = event.pointerType === "touch";
      if (isTouch && !didLongPress.current) {
        // Chrome sends no touchmove for moves this small
        pressPoint.current = { x: event.clientX, y: event.clientY };
      } else if (isTouch && hasMoved(pressPoint.current, event)) {
        closedByDrag.current = true;
        setMenuOpen(false);
        return;
      }
      if (isTouch || menuOpen) event.stopPropagation();
    },
    onTouchEnd: cancelLongPress,
    onTouchCancel: cancelLongPress,
    onClickCapture: (event) => {
      // Keyboards click too, and no click follows a drag to clear this
      if (!didLongPress.current || event.detail === 0) return;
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
    wasClosedByDrag: () => closedByDrag.current,
    buttonProps,
  };
}
