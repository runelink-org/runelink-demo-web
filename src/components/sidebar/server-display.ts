export function getServerMonogram(title: string): string {
  const words = title.trim().split(/\s+/u).filter(Boolean);
  return words
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}
