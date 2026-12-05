import { useEffect } from "react";
import type { RefObject } from "react";

// How much a pull moves the content at first, before it starts to resist
const PULL_RATE = 0.55;
// How long the wheel must rest before the content springs back
const WHEEL_RELEASE_MS = 120;
const SPRING_BACK = "transform 450ms cubic-bezier(0.22, 1.2, 0.36, 1)";

// Each pixel pulled moves the content less than the last, without a limit
// short of the scroller's height that it never reaches
function rubberBand(stretch: number, height: number): number {
  const distance = Math.abs(stretch);
  const offset = height - height / ((distance * PULL_RATE) / height + 1);
  return Math.sign(stretch) * offset;
}

function wheelPixels(event: WheelEvent, pageHeight: number): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return event.deltaY * pageHeight;
  }
  return event.deltaY;
}

// Text fields, such as the inline message editor, scroll on their own.
function isInTextField(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("textarea, [contenteditable='true']") !== null
  );
}

// Lets scrolling past either end of `scroller`, a reversed (`column-reverse`)
// scroller, pull its `content` a little way and spring back, instead of
// stopping hard, the same on every platform.
export function useElasticOverscroll(
  scrollerRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>
): void {
  useEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return undefined;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    // How far the content has been pulled past an edge, before resistance.
    // Positive pulls it down, past the top.
    let stretch = 0;
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;
    let touchY: number | null = null;

    const render = (spring: boolean) => {
      content.style.transition = spring ? SPRING_BACK : "";
      content.style.transform =
        stretch === 0
          ? ""
          : `translateY(${rubberBand(stretch, scroller.clientHeight)}px)`;
    };

    const release = () => {
      clearTimeout(releaseTimer);
      if (stretch === 0) return;
      stretch = 0;
      render(true);
    };

    // Pushing back toward the edge stops at it, rather than pulling past the
    // other one.
    const pull = (delta: number) => {
      stretch =
        stretch === 0 || Math.sign(stretch + delta) === Math.sign(stretch)
          ? stretch + delta
          : 0;
      render(false);
    };

    // Whether the content is scrolled to the edge it would be pulled past. The
    // scroller is reversed, so its scroll position is 0 at the bottom and
    // negative above it.
    const isAtEdge = (direction: number): boolean =>
      direction > 0
        ? scroller.scrollTop <=
          scroller.clientHeight - scroller.scrollHeight + 1
        : scroller.scrollTop >= -1;

    const canPull = (delta: number): boolean => {
      if (stretch !== 0) return true;
      return delta !== 0 && !reducedMotion.matches && isAtEdge(delta);
    };

    // Scrolling away from the edge, such as to keep the reader's place as
    // older messages load, lets go.
    const handleScroll = () => {
      if (stretch !== 0 && !isAtEdge(stretch)) release();
    };

    const handleWheel = (event: WheelEvent) => {
      // Pinch zooming
      if (event.ctrlKey || isInTextField(event.target)) return;
      const delta = -wheelPixels(event, scroller.clientHeight);
      if (stretch !== 0 && Math.sign(delta) !== Math.sign(stretch)) {
        release();
        return;
      }
      if (!canPull(delta)) return;
      pull(delta);
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(release, WHEEL_RELEASE_MS);
    };

    const handleTouchStart = (event: TouchEvent) => {
      touchY =
        event.touches.length === 1 && !isInTextField(event.target)
          ? event.touches[0].clientY
          : null;
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (touchY === null || event.touches.length !== 1) return;
      const y = event.touches[0].clientY;
      const delta = y - touchY;
      touchY = y;
      // Moves that are already scrolling can't be taken over
      if (!event.cancelable || !canPull(delta)) return;
      // Follow the finger instead of scrolling while past an edge
      event.preventDefault();
      pull(delta);
    };

    const handleTouchEnd = () => {
      touchY = null;
      release();
    };

    scroller.addEventListener("scroll", handleScroll, { passive: true });
    scroller.addEventListener("wheel", handleWheel, { passive: true });
    scroller.addEventListener("touchstart", handleTouchStart, {
      passive: true,
    });
    scroller.addEventListener("touchmove", handleTouchMove, { passive: false });
    scroller.addEventListener("touchend", handleTouchEnd);
    scroller.addEventListener("touchcancel", handleTouchEnd);
    return () => {
      clearTimeout(releaseTimer);
      scroller.removeEventListener("scroll", handleScroll);
      scroller.removeEventListener("wheel", handleWheel);
      scroller.removeEventListener("touchstart", handleTouchStart);
      scroller.removeEventListener("touchmove", handleTouchMove);
      scroller.removeEventListener("touchend", handleTouchEnd);
      scroller.removeEventListener("touchcancel", handleTouchEnd);
      content.style.transition = "";
      content.style.transform = "";
    };
  }, [scrollerRef, contentRef]);
}
