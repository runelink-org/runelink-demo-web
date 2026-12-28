import { createContext } from "react";
import type { AppRoute } from "./app-route";

/** Opens the page of the app that a link in a message leads to. */
export const OpenLinkContext = createContext<
  ((route: AppRoute) => void) | null
>(null);
