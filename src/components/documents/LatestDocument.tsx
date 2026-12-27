import { memo } from "react";
import { cn } from "@/lib/utils";

const LINE_BREAK = /\r?\n/u;

function LatestDocumentContent({
  original,
  latest,
}: {
  original: string;
  latest: string;
}) {
  const originalLines = new Set(original.split(LINE_BREAK));
  return (
    <div className="flex min-h-40 flex-1 flex-col gap-1.5">
      <p className="text-sm font-medium">Latest</p>
      <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border bg-muted/30 px-2.5 py-2 font-mono text-base leading-5 wrap-anywhere whitespace-pre-wrap md:text-[13px]">
        {latest.split(LINE_BREAK).map((line, index) => (
          <div
            // oxlint-disable-next-line react/no-array-index-key -- Lines can repeat and have no state.
            key={index}
            className={cn(
              "min-h-5",
              !originalLines.has(line) &&
                "-mx-1 rounded-xs bg-amber-400/35 px-1"
            )}
          >
            {line}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * A document's latest text, with the lines that the original lacks highlighted.
 * It only renders again when they change, so typing beside a long one is fast.
 */
export const LatestDocument = memo(LatestDocumentContent);
