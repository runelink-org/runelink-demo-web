import { useEffect, useState } from "react";

// Longer than between a tab showing and getting the focus
const RETURN_DELAY_MS = 100;

/** Counts how often the user came back to the app, from another tab or window. */
export function useReturnCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function handleReturn() {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      // Showing the tab often focuses it too, which is a single return
      timer = setTimeout(() => {
        setCount((previous) => previous + 1);
      }, RETURN_DELAY_MS);
    }
    document.addEventListener("visibilitychange", handleReturn);
    window.addEventListener("focus", handleReturn);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleReturn);
      window.removeEventListener("focus", handleReturn);
    };
  }, []);
  return count;
}
