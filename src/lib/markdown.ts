import { canFormat, looksLikeLink, splitMessageLinks } from "./message-links";
import type { MessageSegment } from "./message-links";

export type InlineStyle =
  "strong" | "emphasis" | "underline" | "strikethrough" | "spoiler";

export type Inline =
  | string
  | { type: InlineStyle; mark: string; children: Inline[] }
  | { type: "code"; mark: string; text: string }
  // A character after a backslash
  | { type: "escape"; text: string }
  | { type: "url"; text: string; href: string }
  // A link whose text isn't its URL
  | { type: "link"; href: string; children: Inline[] };

type BlockContent =
  | { type: "paragraph"; children: Inline[] }
  | { type: "heading"; level: number; mark: string; children: Inline[] }
  | { type: "code"; language: string; text: string }
  | { type: "quote"; children: Block[] }
  | { type: "list"; ordered: boolean; items: ListItem[] }
  | {
      type: "table";
      /** Its end has the line below it too, which aligns the columns. */
      header: TableRow;
      alignments: (Alignment | undefined)[];
      rows: TableRow[];
    };

/** A block, with how many blank lines are before it. */
export type Block = BlockContent & { gap: number };

/** An ordered list's items keep the numbers they were written with. */
export type ListItem = {
  number: number | undefined;
  /** What it starts with, such as `1. `. */
  mark: string;
  /** What makes it a checklist's. Numbered items have none. */
  checkbox: Checkbox | undefined;
  children: Block[];
};

export type Checkbox = {
  /** Such as `[x] `. */
  mark: string;
  isChecked: boolean;
  /** Where its `x` or space is in the body. */
  offset: number;
};

export type Alignment = "left" | "center" | "right";

/**
 * Rows may have more or fewer cells than the header. Filling them in could make
 * millions from a short body.
 */
export type TableRow = {
  cells: TableCell[];
  /** What follows its last cell, such as ` |`. */
  end: string;
};

export type TableCell = {
  /** What separates it from what is before it, such as ` | `. */
  mark: string;
  children: Inline[];
};

// Bounds how deep quotes and lists nest. Inline styles can't nest in themselves.
const MAX_DEPTH = 5;
const MAX_CACHED = 1000;

// Anything that could start Markdown, for skipping the parser without it
const MAYBE_MARKDOWN = /[*[\\_`|~]|^[\t ]*(?:#{1,3}|[>-]|\d+\.) /mu;
// Likewise for inline Markdown, or a link, which has at least one dot or colon
const MAYBE_INLINE = /[*[\\_`|~.:]/u;
const FENCE = "```";
const FENCE_START = /^ {0,3}```([\w#+.-]*)[\t ]*$/u;
const HEADING = /^(#{1,3}) +(\S.*)$/u;
const LIST_ITEM = /^([\t ]*)([*-]|(\d{1,3})\.) +(?=\S)/u;
const CHECKBOX = /^\[[ Xx]\] +(?=\S)/u;
const DELIMITER_ROW = /^[\t :|-]+$/u;
const DELIMITER_CELL = /^:?-+:?$/u;
// Pipes after a backslash are part of a cell, even in code
const CELL = /(^[\t ]*\|?|\|)((?:\\\||[^|])*)/gu;

const MARKS = new Map<string, InlineStyle>([
  ["**", "strong"],
  ["*", "emphasis"],
  ["__", "underline"],
  ["_", "emphasis"],
  ["~~", "strikethrough"],
  ["||", "spoiler"],
]);
// Escapes of what starts a block only work where one would start
const TOKEN =
  /\\(?:[*[\]_`|~]|(?<=^[\t ]*\\)(?:#(?=#{0,2} )|[>-](?= )))|`+|\*+|_+|~+|\|+|[[\]]/gmu;
const MARKS_IN_URL = /\\.|([*_|~])\1*/gu;
const WORD = /[\p{L}\p{N}]/u;
const SHRUG = String.raw`¯\_(ツ)_/¯`;

const cache = new Map<string, Block[]>();

/**
 * Parses a message's body as a small subset of Markdown, similar to Discord's.
 * What isn't valid Markdown stays as text.
 */
export function parseMarkdown(body: string): Block[] {
  if (!canFormat(body)) {
    return [{ type: "paragraph", gap: 0, children: [body] }];
  }
  const cached = cache.get(body);
  if (cached) return cached;
  const blocks: Block[] = MAYBE_MARKDOWN.test(body)
    ? parseBlocks(
        body.split(/\r?\n/u),
        // Only checkboxes need these
        mayHaveCheckbox(body)
          ? Array.from(body.matchAll(/\r?\n|$/gu), ({ index }) => index)
          : [],
        0
      )
    : [
        {
          type: "paragraph",
          gap: 0,
          children: splitMessageLinks(body).map(toInline),
        },
      ];
  if (cache.size >= MAX_CACHED) cache.clear();
  cache.set(body, blocks);
  return blocks;
}

/** Whether a body may have checkboxes, without parsing it. */
export function mayHaveCheckbox(body: string): boolean {
  return /\[[ Xx]\] /u.test(body);
}

/** Checks or unchecks the checkbox at an offset of a body, if there is one. */
export function toggleCheckbox(body: string, offset: number): string {
  if (!/^\[[ Xx]\]$/u.test(body.slice(offset - 1, offset + 2))) return body;
  const state = body[offset] === " " ? "x" : " ";
  return body.slice(0, offset) + state + body.slice(offset + 1);
}

/** The text of a message without its Markdown, hiding its spoilers. */
export function markdownText(body: string): string {
  return parseMarkdown(body).map(blockText).join("\n");
}

export function blockText(block: Block): string {
  switch (block.type) {
    case "code": {
      return block.text;
    }
    case "quote": {
      return block.children.map(blockText).join("\n");
    }
    case "list": {
      return block.items
        .map(({ children }) => children.map(blockText).join("\n"))
        .join("\n");
    }
    case "table": {
      return [block.header, ...block.rows]
        .map(({ cells }) =>
          cells
            .map(({ children }) => inlineText(children, "(spoiler)"))
            .join(" | ")
        )
        .join("\n");
    }
    case "heading":
    case "paragraph": {
      return inlineText(block.children, "(spoiler)");
    }
  }
}

export function inlineText(nodes: Inline[], spoilerText?: string): string {
  return nodes
    .map((node) => {
      if (typeof node === "string") return node;
      if ("text" in node) return node.text;
      return node.type === "spoiler" && spoilerText !== undefined
        ? spoilerText
        : inlineText(node.children, spoilerText);
    })
    .join("");
}

/**
 * `lineEnds` is where each line ends in the body. Lines in quotes and lists have
 * their start cut off, so offsets are counted back from the end.
 * It is empty for a body without checkboxes.
 */
function parseBlocks(
  lines: string[],
  lineEnds: number[],
  depth: number
): Block[] {
  const blocks: Block[] = [];
  let textStart = 0;
  let index = 0;
  let isFenceUnclosed = false;

  /** Adds the text before a block, without blank lines next to blocks. */
  function endText() {
    let start = textStart;
    let end = index;
    if (start > 0 || depth > 0) {
      while (start < end && lines[start]?.trim() === "") start++;
    }
    if (end < lines.length || depth > 0) {
      while (end > start && lines[end - 1]?.trim() === "") end--;
    }
    if (start < end) {
      const children = parseInline(lines.slice(start, end).join("\n"));
      blocks.push({ type: "paragraph", gap: start - textStart, children });
      textStart = end;
    }
  }

  function blockAt(at: number): { block: BlockContent; end: number } | null {
    const line = lines[at] ?? "";
    const heading = HEADING.exec(line);
    if (heading) {
      const [, marks = "", text = ""] = heading;
      const children = parseInline(text);
      return {
        block: {
          type: "heading",
          level: marks.length,
          mark: line.slice(0, line.length - text.length),
          children,
        },
        end: at + 1,
      };
    }
    const fence = FENCE_START.exec(line);
    // Once one has no end, neither do those after it
    if (fence && !isFenceUnclosed) {
      let last = at + 1;
      while (
        last < lines.length &&
        !(lines[last] ?? "").trimEnd().endsWith(FENCE)
      ) {
        last++;
      }
      if (last < lines.length) {
        const code = lines.slice(at + 1, last);
        const rest = (lines[last] ?? "").trimEnd().slice(0, -FENCE.length);
        if (rest.trim() !== "") code.push(rest);
        const [, language = ""] = fence;
        return {
          block: { type: "code", language, text: code.join("\n") },
          end: last + 1,
        };
      }
      isFenceUnclosed = true;
    }
    if (depth === MAX_DEPTH) return null;
    if (line.startsWith("> ")) {
      let end = at + 1;
      while (/^>(?: |$)/u.test(lines[end] ?? "")) end++;
      const quoted = lines.slice(at, end).map((other) => other.slice(2));
      const children = parseBlocks(quoted, lineEnds.slice(at, end), depth + 1);
      return { block: { type: "quote", children }, end };
    }
    return LIST_ITEM.test(line) ? listAt(at) : tableAt(at);
  }

  function tableAt(at: number): { block: BlockContent; end: number } | null {
    const delimiter = lines[at + 1] ?? "";
    if (!isTableRow(delimiter) || !DELIMITER_ROW.test(delimiter)) return null;
    if (!isTableRow(lines[at])) return null;
    const { cells, end: headerEnd } = parseRow(lines[at] ?? "");
    const marks = parseRow(delimiter).cells.map((cell) =>
      inlineText(cell.children)
    );
    if (
      marks.length !== cells.length ||
      !marks.every((mark) => DELIMITER_CELL.test(mark))
    ) {
      return null;
    }
    let end = at + 2;
    while (isTableRow(lines[end])) end++;
    return {
      block: {
        type: "table",
        header: { cells, end: `${headerEnd}\n${delimiter}` },
        alignments: marks.map(alignmentOf),
        rows: lines.slice(at + 2, end).map(parseRow),
      },
      end,
    };
  }

  function listAt(at: number): { block: BlockContent; end: number } {
    const items: ListItem[] = [];
    let end = at;
    const isOrdered = LIST_ITEM.exec(lines[at] ?? "")?.[3] !== undefined;
    for (;;) {
      const marker = LIST_ITEM.exec(lines[end] ?? "");
      if (!marker) break;
      const [mark, { length: indent } = "", , number] = marker;
      const { length: width } = mark;
      if (isOrdered !== (number !== undefined)) break;
      const start = end;
      const text = (lines[start] ?? "").slice(width);
      const checkboxMark = isOrdered ? undefined : CHECKBOX.exec(text)?.[0];
      const content = [text.slice(checkboxMark?.length ?? 0)];
      end++;
      // Its other lines are indented further, with blank ones between them
      for (let next = end; next < lines.length; next++) {
        const line = lines[next] ?? "";
        if (line.trim() === "") continue;
        const lineIndent = line.search(/[^\t ]/u);
        if (lineIndent <= indent) break;
        for (; end < next; end++) content.push("");
        content.push(line.slice(Math.min(lineIndent, width)));
        end++;
      }
      items.push({
        number: number === undefined ? undefined : Number(number),
        mark,
        checkbox:
          checkboxMark === undefined
            ? undefined
            : {
                mark: checkboxMark,
                isChecked: !checkboxMark.startsWith("[ ]"),
                offset: (lineEnds[start] ?? 0) - text.length + 1,
              },
        children: parseBlocks(content, lineEnds.slice(start, end), depth + 1),
      });
    }
    return { block: { type: "list", ordered: isOrdered, items }, end };
  }

  while (index < lines.length) {
    const found = blockAt(index);
    if (found) {
      endText();
      blocks.push({ ...found.block, gap: index - textStart });
      index = found.end;
      textStart = index;
    } else {
      index++;
    }
  }
  endText();
  return blocks;
}

/** Whether a line may be in a table, rather than start another block. */
function isTableRow(line = ""): boolean {
  return (
    line.includes("|") &&
    !line.startsWith("> ") &&
    !HEADING.test(line) &&
    !LIST_ITEM.test(line)
  );
}

function parseRow(line: string): TableRow {
  const cells: TableCell[] = [];
  let end = "";
  for (const [, pipe = "", content = ""] of line.matchAll(CELL)) {
    const text = content.trim();
    const start = content.length - content.trimStart().length;
    const children = parseInline(text.replaceAll(String.raw`\|`, "|"));
    cells.push({ mark: end + pipe + content.slice(0, start), children });
    end = content.slice(start + text.length);
  }
  // The last pipe only ends the row
  const last = cells.at(-1);
  if (cells.length > 1 && last?.children.length === 0) {
    cells.pop();
    end = last.mark;
  }
  return { cells, end };
}

function alignmentOf(mark: string): Alignment | undefined {
  if (mark.endsWith(":")) return mark.startsWith(":") ? "center" : "right";
  return mark.startsWith(":") ? "left" : undefined;
}

function toInline({ text, href }: MessageSegment): Inline {
  return href === undefined ? text : { type: "url", text, href };
}

/**
 * Reads the text once, left to right. Marks that may open a style are added as
 * text, and closing one replaces it and all after it. Those never closed are
 * text already.
 */
function parseInline(text: string): Inline[] {
  if (!MAYBE_INLINE.test(text)) return text === "" ? [] : [text];
  const nodes: Inline[] = [];
  // The latest first. At most one of each mark, so this stays short.
  let open: { mark: string; index: number }[] = [];
  const links = splitMessageLinks(text).filter(
    ({ href }) => href !== undefined
  );
  let nextLink = 0;
  let position = 0;
  let token = nextToken();
  const backticks = lastBackticks(text);

  function nextToken() {
    TOKEN.lastIndex = position;
    return TOKEN.exec(text);
  }

  function addText(end: number) {
    if (end > position) nodes.push(text.slice(position, end));
    position = end;
  }

  function openMark(mark: string) {
    const others = open.filter((other) => other.mark !== mark);
    open = [{ mark, index: nodes.length }, ...others];
    nodes.push(mark);
  }

  /** Takes what a mark opened, along with the mark. */
  function close(mark: string): Inline[] {
    const at = open.findIndex((other) => other.mark === mark);
    const start = open[at]?.index ?? nodes.length;
    open = open.slice(at + 1);
    return nodes.splice(start).slice(1);
  }

  function linkAt(at: number): MessageSegment | undefined {
    while ((links[nextLink]?.start ?? at) < at) nextLink++;
    return links[nextLink];
  }

  /** Where a URL ends, without marks at its end that close a style. */
  function urlEnd(url: string): number {
    let start = url.length;
    while (!/[\p{L}\p{N}/]/u.test(url.charAt(start - 1))) start--;
    const rest = url.slice(start);
    const marks = [...rest.matchAll(MARKS_IN_URL)].filter(
      ([run]) => run.length <= 3
    );
    // The one that closes the latest style, since others may be part of the URL
    const closing = open
      .map(({ mark }) => marks.find(([run]) => closingMark(run) === mark))
      .find((found) => found !== undefined);
    if (closing === undefined) return url.length;
    // Punctuation at the end of a sentence isn't part of it either
    const isPunctuation = /^[!,.:;?]+$/u.test(rest.slice(0, closing.index));
    return isPunctuation ? start : start + closing.index;
  }

  function addMarks(run: string, start: number) {
    const before = text[start - 1] ?? " ";
    const after = text[start + run.length] ?? " ";
    // Underscores within words are part of them
    const isUnderscore = run.startsWith("_");
    const canClose = /\S/u.test(before) && !(isUnderscore && WORD.test(after));
    const canOpen = /\S/u.test(after) && !(isUnderscore && WORD.test(before));
    let rest = run;
    while (rest !== "") {
      const closing = canClose ? closingMark(rest) : undefined;
      const mark = closing ?? (canOpen ? openingMark(rest) : undefined);
      const style = MARKS.get(mark ?? "");
      if (mark === undefined || !style) {
        nodes.push(rest);
        break;
      }
      if (closing === undefined) openMark(mark);
      else nodes.push({ type: style, mark, children: close(mark) });
      rest = rest.slice(mark.length);
    }
  }

  /** The latest open mark that a run may close. */
  function closingMark(run: string): string | undefined {
    // Two are one mark, while three are two in either order
    return open.find(({ mark }) =>
      run.length === 2 ? mark === run : run.startsWith(mark)
    )?.mark;
  }

  function openingMark(run: string): string | undefined {
    return [run.slice(0, 2), run.slice(0, 1)].find(
      (mark) => MARKS.has(mark) && !isOpen(mark)
    );
  }

  function isOpen(mark: string): boolean {
    return open.some((other) => other.mark === mark);
  }

  while (position < text.length) {
    const link = linkAt(position);
    if (link?.href !== undefined && link.start <= (token?.index ?? Infinity)) {
      addText(link.start);
      const end = urlEnd(link.text);
      nodes.push({
        type: "url",
        text: link.text.slice(0, end),
        href: link.href.slice(0, link.href.length - link.text.length + end),
      });
      position = link.start + end;
      if (token && token.index < position) token = nextToken();
      continue;
    }
    if (!token) break;
    const [mark] = token;
    const { index: start } = token;
    addText(start);
    position = start + mark.length;
    if (mark.startsWith("\\")) {
      if (text.startsWith(SHRUG, start - 1)) {
        position = start - 1 + SHRUG.length;
        nodes.push(text.slice(start, position));
      } else {
        nodes.push({ type: "escape", text: mark.slice(1) });
      }
    } else if (mark.startsWith("`")) {
      if ((backticks.get(mark.length) ?? 0) > start) {
        const end = closingBackticks(text, position, mark.length);
        const code = text.slice(position, end);
        // Spaces separate backticks in the code from those around it
        nodes.push({
          type: "code",
          mark,
          text: code.replace(/^ (`.*|.*`) $/su, "$1"),
        });
        position = end + mark.length;
      } else {
        nodes.push(mark);
      }
    } else if (mark === "[") {
      openMark(mark);
    } else if (mark === "]") {
      const target = text[position] === "(" ? linkAt(position + 1) : undefined;
      const end = position + 1 + (target?.text.length ?? 0);
      if (
        isOpen("[") &&
        target?.start === position + 1 &&
        // Written with its protocol
        target.href === target.text &&
        text[end] === ")"
      ) {
        const label = close("[");
        if (isHonestLabel(label)) {
          nodes.push({ type: "link", href: target.href, children: label });
          position = end + 1;
        } else {
          nodes.push("[", ...label, mark);
        }
      } else {
        open = open.filter((other) => other.mark !== "[");
        nodes.push(mark);
      }
    } else if (mark.length > 3) {
      nodes.push(mark);
    } else {
      addMarks(mark, start);
    }
    token = nextToken();
  }
  addText(text.length);
  return nodes;
}

/** Whether a link's text is visible and doesn't seem to lead elsewhere. */
function isHonestLabel(label: Inline[]): boolean {
  const text = inlineText(label);
  return (
    /[\p{L}\p{N}\p{P}\p{S}]/u.test(text) &&
    !looksLikeLink(text) &&
    !label.some(isInteractive)
  );
}

/** Whether it has something to click, which links can't contain. */
function isInteractive(node: Inline): boolean {
  if (typeof node === "string") return false;
  if (node.type === "url" || node.type === "spoiler") return true;
  return "children" in node && node.children.some(isInteractive);
}

/** Where the last run of backticks of each length starts. */
function lastBackticks(text: string): Map<number, number> {
  return new Map(
    [...text.matchAll(/`+/gu)].map(({ 0: run, index }) => [run.length, index])
  );
}

/** Where the next run of just as many backticks starts, which must exist. */
function closingBackticks(text: string, from: number, length: number): number {
  const runs = /`+/gu;
  runs.lastIndex = from;
  let run = runs.exec(text);
  while (run && run[0].length !== length) run = runs.exec(text);
  return run?.index ?? text.length;
}
