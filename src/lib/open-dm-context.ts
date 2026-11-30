import type { UserRef } from "@runelink/sdk";
import { createContext } from "react";

/** Opens the account's primary one-to-one DM with a user, or starts one. */
export const OpenDmContext = createContext<((userRef: UserRef) => void) | null>(
  null
);
