const UNITS = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;

/** A file's size for people, such as "1.2 MB". */
export function formatSize(bytes: number): string {
  const power = Math.min(
    // Rounded first, so that 999,999 bytes is 1 MB rather than 1,000 kB
    Math.floor(Math.log10(Math.max(Number(bytes.toPrecision(2)), 1)) / 3),
    UNITS.length - 1
  );
  const value = bytes / 1000 ** power;
  return new Intl.NumberFormat(undefined, {
    style: "unit",
    unit: UNITS[power] ?? "byte",
    unitDisplay: power === 0 ? "long" : "short",
    maximumFractionDigits: value < 10 ? 1 : 0,
  }).format(value);
}
