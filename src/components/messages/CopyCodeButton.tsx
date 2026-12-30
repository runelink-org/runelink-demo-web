import { useEffect, useState } from "react";
import { buttonVariants } from "@/components/ui/button-variants";
import { copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

const COPIED_MS = 1500;
// Messages can have many of these, and a Button with an SVG in it takes several
// times as long to render as a plain one with its icon in CSS
const STYLE = cn(
  buttonVariants({ variant: "ghost", size: "icon-xs" }),
  // Over the end of the first line of the code, which would go above it when
  // faded
  "peer/copy absolute top-1.5 right-1.5 z-1 text-muted-foreground before:size-3 before:bg-current before:forced-color-adjust-none forced-colors:before:bg-[ButtonText]"
);
// Touch screens can't hover to show it
const COPY_STYLE = cn(
  STYLE,
  "before:mask-copy not-pointer-coarse:opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100"
);
const COPIED_STYLE = cn(STYLE, "before:mask-check");

/**
 * Shows while its `group/code` is hovered, and turns into a check for a moment
 * once it has copied.
 */
export function CopyCodeButton({ code }: { code: string }) {
  const [isCopied, setIsCopied] = useState(false);

  useEffect(() => {
    if (!isCopied) return undefined;
    const timeout = setTimeout(() => {
      setIsCopied(false);
    }, COPIED_MS);
    return () => {
      clearTimeout(timeout);
    };
  }, [isCopied]);

  return (
    <button
      type="button"
      className={isCopied ? COPIED_STYLE : COPY_STYLE}
      data-copied={isCopied || undefined}
      aria-label={isCopied ? "Copied" : "Copy code"}
      onClick={() => {
        void copyToClipboard(code, null).then(setIsCopied);
      }}
    />
  );
}
