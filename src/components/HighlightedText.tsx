import type { TextRange } from "@/lib/text-range";

/** Text with a part of it highlighted, if any. */
export function HighlightedText({
  text,
  range,
}: {
  text: string;
  range: TextRange | null;
}) {
  if (range === null) return text;
  return (
    <>
      {text.slice(0, range.start)}
      <mark className="rounded-xs bg-amber-400/35 font-semibold text-foreground">
        {text.slice(range.start, range.end)}
      </mark>
      {text.slice(range.end)}
    </>
  );
}
