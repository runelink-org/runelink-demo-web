import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { appAtomRegistry, stateAtom } from "@/lib/atom-registry";

const STORAGE_KEY = "runelink.demo.hour-cycle";

const HourCycleSchema = Schema.Literals(["h12", "h23"]);
/** 12-hour or 24-hour time, as `Intl.DateTimeFormat` names them. */
export type HourCycle = typeof HourCycleSchema.Type;
const decodeHourCycle = Schema.decodeUnknownOption(HourCycleSchema);

function localeHourCycle(): HourCycle {
  const { hour12 } = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
  }).resolvedOptions();
  return hour12 === true ? "h12" : "h23";
}

/** How the app shows times, which follows the locale until the user chooses. */
export const hourCycleAtom = stateAtom<HourCycle>(localeHourCycle());

function loadHourCycle(): void {
  appAtomRegistry.set(
    hourCycleAtom,
    Option.getOrElse(
      decodeHourCycle(window.localStorage.getItem(STORAGE_KEY)),
      localeHourCycle
    )
  );
}

/** Loads the stored choice, which other tabs can change. */
export function initializeHourCycle(): void {
  loadHourCycle();
  window.addEventListener("storage", loadHourCycle);
}

export function setHourCycle(hourCycle: HourCycle): void {
  appAtomRegistry.set(hourCycleAtom, hourCycle);
  window.localStorage.setItem(STORAGE_KEY, hourCycle);
}
