import { useEffect, useState } from "react";
import { copyToClipboard } from "@/lib/clipboard";

const COPIED_MS = 1500;

/** Copies text, and says whether it was copied within the last moment. */
export function useCopied(text: string) {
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

  return {
    isCopied,
    copy: () => {
      void copyToClipboard(text, null).then(setIsCopied);
    },
  };
}
