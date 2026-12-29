import { useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";

// Matches Tailwind's `pointer-coarse` variant. On-screen keyboards have no
// Shift+Enter or Escape.
const touchInputQuery = window.matchMedia("(pointer: coarse)");

function subscribeToTouchInput(onChange: () => void): () => void {
  touchInputQuery.addEventListener("change", onChange);
  return () => {
    touchInputQuery.removeEventListener("change", onChange);
  };
}

function getIsTouchInput(): boolean {
  return touchInputQuery.matches;
}

export function useIsTouchInput(): boolean {
  return useSyncExternalStore(subscribeToTouchInput, getIsTouchInput);
}

/** Whether a key press submits a message rather than adding a line to it. With
 * touch input, Enter adds a line unless Ctrl or Cmd is held. */
export function isSubmitKey(
  event: KeyboardEvent<HTMLTextAreaElement>
): boolean {
  return (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.nativeEvent.isComposing &&
    (!getIsTouchInput() || event.ctrlKey || event.metaKey)
  );
}
