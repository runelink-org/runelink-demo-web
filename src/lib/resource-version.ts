type VersionedResource = { updated_at: string };

function fraction(timestamp: string): string {
  return (/\.(\d+)/u.exec(timestamp)?.[1] ?? "").padEnd(9, "0");
}

/** Orders timestamps, including the precision Date.parse drops. */
export function compareTimestamps(left: string, right: string): number {
  const milliseconds = Date.parse(left) - Date.parse(right);
  if (milliseconds !== 0) return milliseconds;
  // Compare fractional seconds separately because Date.parse drops precision
  // beyond milliseconds. Parsing above also accounts for timezone offsets.
  return fraction(left).localeCompare(fraction(right));
}

export function compareResourceVersions(
  left: VersionedResource,
  right: VersionedResource
): number {
  return compareTimestamps(left.updated_at, right.updated_at);
}

export function newestResource<T extends VersionedResource>(
  incoming: T,
  current: T | undefined
): T {
  return current && compareResourceVersions(current, incoming) > 0
    ? current
    : incoming;
}
