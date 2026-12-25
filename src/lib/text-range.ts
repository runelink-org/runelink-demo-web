export type TextRange = { start: number; end: number };

/** Where a text has a part, ignoring case. */
export function rangeOf(text: string, part: string): TextRange | null {
  const start = text.toLowerCase().indexOf(part.toLowerCase());
  return start === -1 ? null : { start, end: start + part.length };
}
