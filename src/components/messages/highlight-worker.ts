import { createCssVariablesTheme, createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { bundledLanguages } from "shiki/langs";

export type HighlightRequest = { key: string; language: string; code: string };
/** Plain text when it has no color. */
export type CodePiece = { text: string; color?: string };
export type HighlightResponse = { key: string; pieces: CodePiece[] };

// Its colors are the --code variables in index.css
const theme = createCssVariablesTheme({
  name: "code",
  variablePrefix: "--code-",
  fontStyle: false,
});
const highlighterPromise = createHighlighterCore({
  themes: [theme],
  engine: createJavaScriptRegexEngine({ forgiving: true }),
});

function isLanguage(name: string): name is keyof typeof bundledLanguages {
  return Object.hasOwn(bundledLanguages, name);
}

// Some grammars take far longer on long lines, such as seconds for Markdown.
// Code past these stays plain.
const MAX_CODE_LENGTH = 10_000;
const MAX_LINE_LENGTH = 500;

// Each language loads once a message uses it
async function highlight(code: string, language: string): Promise<CodePiece[]> {
  const lang = language.toLowerCase();
  if (!isLanguage(lang) || code.length > MAX_CODE_LENGTH) {
    return [{ text: code }];
  }
  const highlighter = await highlighterPromise;
  await highlighter.loadLanguage(bundledLanguages[lang]);
  const lines = highlighter.codeToTokensBase(code, {
    lang,
    theme: "code",
    tokenizeMaxLineLength: MAX_LINE_LENGTH,
  });
  const pieces: CodePiece[] = [];
  for (const [index, line] of lines.entries()) {
    if (index > 0) pieces.push({ text: "\n" });
    for (const { content, color } of line) {
      pieces.push(
        color === "var(--code-foreground)"
          ? { text: content }
          : { text: content, color }
      );
    }
  }
  return pieces;
}

async function respond({ key, language, code }: HighlightRequest) {
  // Such as when a language fails to load
  const pieces = await highlight(code, language).catch(() => [{ text: code }]);
  postMessage({ key, pieces } satisfies HighlightResponse);
}

addEventListener("message", ({ data }: MessageEvent<HighlightRequest>) => {
  void respond(data);
});
