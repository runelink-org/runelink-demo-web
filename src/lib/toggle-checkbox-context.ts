import { createContext } from "react";

/** Toggles a checkbox by its offset in the body, where that can be edited. */
export const ToggleCheckboxContext = createContext<
  ((offset: number) => void) | null
>(null);
