import { useEffect, useState } from "react";
import { buttonVariants } from "@/components/ui/button-variants";
import { copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

const COPIED_MS = 1500;
// Messages can have many of these, and a Button with an SVG in it takes several
// times as long to render as a plain one with its icon in CSS
const STYLE = cn(
  buttonVariants({ variant: "ghost", size: "icon-xs" }),
  "text-muted-foreground before:size-3 before:bg-current before:forced-color-adjust-none forced-colors:before:bg-[ButtonText]"
);
const COPY_STYLE = cn(STYLE, "before:mask-copy");
const COPIED_STYLE = cn(STYLE, "before:mask-check");

/** Turns into a check for a moment once it has copied. */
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
      aria-label={isCopied ? "Copied" : "Copy code"}
      onClick={() => {
        void copyToClipboard(code, null).then(setIsCopied);
      }}
    />
  );
}
