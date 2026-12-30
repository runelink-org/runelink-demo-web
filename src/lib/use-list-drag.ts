import * as Equal from "effect/Equal";
import { useEffect, useRef, useState } from "react";
import type { HTMLAttributes } from "react";

// How far a pressed pointer moves before a click becomes a drag
const DRAG_THRESHOLD_PX = 5;
// A drag this close to the top or bottom of the list scrolls it, faster
// towards the edge
const AUTO_SCROLL_EDGE_PX = 48;
const AUTO_SCROLL_MAX_PX_PER_MS = 0.6;

export type Point = { x: number; y: number };

type DragState<Id, Target> = {
  id: Id;
  pointerId: number;
  isTouch: boolean;
  target: Target | null;
};

type PressState<Id> = { id: Id; pointerId: number; start: Point };

type ListDragOptions<Id, Target> = {
  // Keeps drags from starting
  isDisabled?: boolean;
  // Where dropping an item at a point would put it, or null for nowhere new.
  // Targets are compared by value
  dropTargetAt: (id: Id, point: Point) => Target | null;
  onDrop: (id: Id, target: Target) => void;
};

/**
 * Drags the items of a scrolling list. A touch drags one after a long press on
 * its `useContextActionsMenu` target, which needs `isDraggable`.
 */
export function useListDrag<Id, Target>({
  isDisabled = false,
  dropTargetAt,
  onDrop,
}: ListDragOptions<Id, Target>) {
  const [drag, setDrag] = useState<DragState<Id, Target> | null>(null);
  // A pressed item that hasn't moved far enough to drag yet
  const pressRef = useRef<PressState<Id> | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const dragPointRef = useRef<Point>({ x: 0, y: 0 });
  // Set when a drag ends, so the click that follows doesn't select the item
  const suppressClickRef = useRef(false);

  const isDragging = drag !== null;
  useEffect(() => {
    const list = listRef.current;
    if (!isDragging || !list) return undefined;
    let lastTime = performance.now();
    let frame = requestAnimationFrame(function follow(time) {
      const { x, y } = dragPointRef.current;
      if (labelRef.current) {
        labelRef.current.style.left = `${x}px`;
        labelRef.current.style.top = `${y}px`;
      }
      const { top, bottom } = list.getBoundingClientRect();
      const depth =
        Math.max(0, y - (bottom - AUTO_SCROLL_EDGE_PX)) -
        Math.max(0, top + AUTO_SCROLL_EDGE_PX - y);
      const fraction = Math.max(-1, Math.min(1, depth / AUTO_SCROLL_EDGE_PX));
      list.scrollTop +=
        fraction * AUTO_SCROLL_MAX_PX_PER_MS * (time - lastTime);
      lastTime = time;
      frame = requestAnimationFrame(follow);
    });
    // Sent to the document if the item was removed, such as by a deletion
    const endIfRemoved = (event: PointerEvent) => {
      if (event.target === document) setDrag(null);
    };
    document.addEventListener("lostpointercapture", endIfRemoved);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("lostpointercapture", endIfRemoved);
    };
  }, [isDragging]);

  function handlePointerDown(event: React.PointerEvent<HTMLElement>, id: Id) {
    suppressClickRef.current = false;
    const { target, currentTarget } = event;
    if (
      isDisabled ||
      event.button !== 0 ||
      !(target instanceof Element) ||
      // Inside the item's open menu, which React bubbles events from
      !currentTarget.contains(target) ||
      // A long press drags anywhere on the item but not around it, while other
      // presses on the item's actions menu open it
      (event.pointerType === "touch"
        ? target === currentTarget
        : target.closest("[aria-haspopup]") !== null)
    ) {
      return;
    }
    pressRef.current = {
      id,
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
    };
  }

  function updateDrag(current: DragState<Id, Target>) {
    const target = dropTargetAt(current.id, dragPointRef.current);
    if (current !== drag || !Equal.equals(target, drag.target)) {
      setDrag({ ...current, target });
    }
  }

  function handlePointerMove(event: React.PointerEvent<HTMLElement>) {
    const point = { x: event.clientX, y: event.clientY };
    if (drag) {
      if (event.pointerId !== drag.pointerId) return;
      dragPointRef.current = point;
      updateDrag(drag);
      return;
    }
    const press = pressRef.current;
    if (
      !press ||
      press.pointerId !== event.pointerId ||
      // Released outside the item, which didn't get the event
      event.buttons === 0 ||
      Math.hypot(point.x - press.start.x, point.y - press.start.y) <
        DRAG_THRESHOLD_PX
    ) {
      return;
    }
    pressRef.current = null;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragPointRef.current = point;
    updateDrag({
      id: press.id,
      pointerId: press.pointerId,
      isTouch: event.pointerType === "touch",
      target: null,
    });
  }

  function handlePointerUp(event: React.PointerEvent<HTMLElement>) {
    pressRef.current = null;
    if (event.pointerId !== drag?.pointerId) return;
    setDrag(null);
    suppressClickRef.current = true;
    if (drag.target !== null) onDrop(drag.id, drag.target);
  }

  /** For the element around each item, which gets the events of its drag. */
  function itemProps(id: Id): HTMLAttributes<HTMLElement> {
    return {
      onPointerDown: (event) => {
        handlePointerDown(event, id);
      },
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: () => {
        pressRef.current = null;
      },
      onLostPointerCapture: (event) => {
        // A touch is first captured by the element it pressed, which loses it
        // to the item as the drag starts
        if (event.target === event.currentTarget) setDrag(null);
      },
      onClickCapture: (event) => {
        if (suppressClickRef.current && event.detail !== 0) {
          suppressClickRef.current = false;
          event.preventDefault();
          event.stopPropagation();
        }
      },
    };
  }

  return {
    drag,
    // For the element that scrolls
    listProps: {
      ref: listRef,
      onScroll: () => {
        if (drag) updateDrag(drag);
      },
    },
    itemProps,
    // For a `DragLabel` while `drag.isTouch`
    labelRef,
  };
}
