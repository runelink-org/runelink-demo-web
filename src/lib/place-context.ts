import type { DmChannel, ServerRef } from "@runelink/sdk";
import { createContext } from "react";

/** Where users are shown, whose menus and server profiles depend on it. */
export type Place = { readonly canModerateMembers: boolean } & (
  | { readonly kind: "server"; readonly serverRef: ServerRef }
  | { readonly kind: "dm"; readonly dmChannel: DmChannel }
);

/** The open server or DM channel, or null where users are on their own. */
export const PlaceContext = createContext<Place | null>(null);

export function serverRefOfPlace(place: Place | null): ServerRef | null {
  return place?.kind === "server" ? place.serverRef : null;
}
