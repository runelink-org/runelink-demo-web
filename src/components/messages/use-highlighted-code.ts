import * as Option from "effect/Option";
import { useEffect, useState } from "react";
import type {
  CodePiece,
  HighlightRequest,
  HighlightResponse,
} from "./highlight-worker";

const MAX_CACHED = 200;

type Listener = (pieces: CodePiece[]) => void;

const cache = new Map<string, CodePiece[]>();
// What waits for each request, so the same code is only sent once
const pending = new Map<string, Listener[]>();
// Starts with the first code that has a language
let worker: Worker | undefined;

// Browsers may block workers, which leaves code plain
const createWorker = Option.liftThrowable(
  () =>
    new Worker(new URL("highlight-worker.ts", import.meta.url), {
      type: "module",
    })
);

function startWorker(): Worker | undefined {
  const started = Option.getOrUndefined(createWorker());
  started?.addEventListener(
    "message",
    ({ data: { key, pieces } }: MessageEvent<HighlightResponse>) => {
      if (cache.size >= MAX_CACHED) cache.clear();
      cache.set(key, pieces);
      for (const listener of pending.get(key) ?? []) listener(pieces);
      pending.delete(key);
    }
  );
  // Such as when it fails to load. The next code starts another.
  started?.addEventListener("error", () => {
    pending.clear();
    worker = undefined;
  });
  return started;
}

function requestHighlight(request: HighlightRequest, listener: Listener) {
  const listeners = pending.get(request.key);
  if (listeners) {
    listeners.push(listener);
    return;
  }
  worker ??= startWorker();
  if (!worker) return;
  pending.set(request.key, [listener]);
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- workers have none
  worker.postMessage(request);
}

/**
 * Highlights code in a worker, returning undefined until then. The code can't
 * change while mounted.
 */
export function useHighlightedCode(
  code: string,
  language: string
): CodePiece[] | undefined {
  const key = `${language}\n${code}`;
  // Kept here too, since the cache may drop it
  const [pieces, setPieces] = useState(() => cache.get(key));

  useEffect(() => {
    if (language !== "" && !pieces) {
      requestHighlight({ key, language, code }, setPieces);
    }
  }, [key, language, code, pieces]);

  return pieces;
}
