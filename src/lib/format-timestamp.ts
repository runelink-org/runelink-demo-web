import type { HourCycle } from "@/lib/hour-cycle";

/** Formats a timestamp in full, as in settings tables. */
export function formatTimestamp(value: string, hourCycle: HourCycle): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle,
  }).format(new Date(value));
}

/** A time as `datetime-local` inputs hold it, in the user's time zone. */
export function toLocalInput(date: Date): string {
  const local = date.getTime() - date.getTimezoneOffset() * 60 * 1000;
  return new Date(local).toISOString().slice(0, 16);
}

/** The time in a `datetime-local` input, or undefined if it isn't complete. */
export function fromLocalInput(value: string): string | undefined {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
