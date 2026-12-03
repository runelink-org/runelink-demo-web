/** Sizes the app to the visible area. Browsers that don't resize the page for
 * the on-screen keyboard, such as iOS Safari, only shrink the visual viewport
 * and scroll the page under it, which pushes the header off screen. */
export function trackVisualViewport(): void {
  const viewport = window.visualViewport;
  if (viewport == null) return;

  const update = () => {
    // Leave pinch zoom alone, which also shrinks the visual viewport.
    if (viewport.scale > 1) return;
    document.documentElement.style.setProperty(
      "--app-height",
      `${viewport.height}px`
    );
    // Undo the browser scrolling the page to the focused input.
    window.scrollTo(0, 0);
  };

  update();
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
}
