/*
 * MessageText puts what an element's Markdown has besides its content in:
 * - data-md-before and data-md-after: the Markdown around its content.
 * - data-md-indent: what starts each line of its content after the first.
 * - data-md-gap: for blocks, how many blank lines come before it.
 * - data-md-text: the Markdown to copy instead of its content.
 */
const BODY = "[data-md-body]";
const MARKER = "[data-md-text]";

/** Copies selected messages and documents as the Markdown they were written in. */
export function copyMarkdown(event: ClipboardEvent) {
  const selection = document.getSelection();
  if (!event.clipboardData || !selection || selection.isCollapsed) return;
  // Firefox can select several ranges, which it copies as text
  if (selection.rangeCount > 1) return;
  const { target } = event;
  if (target instanceof Element && target.closest("input, textarea")) return;
  const range = trimmedRange(selection.getRangeAt(0));
  const text = range && (textInBody(range) ?? textAcrossBodies(range));
  if (text === null) return;
  event.clipboardData.setData("text/plain", text);
  event.preventDefault();
}

/**
 * The range without what it only touches, as where a triple-click ends, but with
 * whole rows when it reaches past one row of a table, so they keep their columns.
 */
function trimmedRange(range: Range): Range | null {
  const root = range.commonAncestorContainer;
  if (root instanceof Text) return range;
  const trimmed = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !range.intersectsNode(node)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.length;
    if (start === end) continue;
    if (trimmed.collapsed) trimmed.setStart(node, start);
    trimmed.setEnd(node, end);
  }
  if (trimmed.collapsed) return null;
  const [first, last] = [trimmed.startContainer, trimmed.endContainer].map(
    (node) => node.parentElement?.closest("tr")
  );
  if (first !== last) {
    if (first) trimmed.setStartBefore(first);
    if (last) trimmed.setEndAfter(last);
  }
  return trimmed;
}

/** The Markdown of a range within one body, or null if it isn't in one. */
function textInBody(range: Range): string | null {
  const { commonAncestorContainer: root } = range;
  const parent = root instanceof Element ? root : root.parentElement;
  if (!parent?.closest(BODY)) return null;
  const { length } = range.toString();
  const whole = range.cloneRange();
  // Elements around the selection are part of it if all of their text is. Code
  // and cells aren't, so they can be copied without their backticks and pipes.
  let element: Element = parent;
  while (
    element.parentElement &&
    !element.matches(`${BODY}, code, td, th`) &&
    element.textContent.length === length
  ) {
    whole.selectNode(element);
    element = element.parentElement;
  }
  const content = whole.cloneContents();
  indentFirstItems(content, range);
  // An item is only indented along with its marker, or with what is around it
  if (element !== root || !content.firstElementChild?.matches(MARKER)) {
    return toMarkdown(content);
  }
  const item = document.importNode(element, false);
  item.append(content);
  return toMarkdown(item);
}

/**
 * Indents the first line of items selected without their marker like their other
 * lines, unless the selection starts in the middle of it.
 */
function indentFirstItems(content: DocumentFragment, range: Range) {
  const start = range.startContainer.parentElement?.closest("[data-md-gap]");
  // Others start with a mark, which is added even if it isn't selected
  if (start?.matches("li > span")) {
    const before = document.createRange();
    before.setStart(start, 0);
    before.setEnd(range.startContainer, range.startOffset);
    const text = before.toString();
    const isAfterMarker = start.previousElementSibling?.matches(MARKER);
    if (text === "" ? isAfterMarker : !text.endsWith("\n")) return;
  }
  for (const item of content.querySelectorAll("li")) {
    if (item.firstElementChild?.matches(MARKER)) continue;
    item.dataset.mdBefore = item.dataset.mdIndent;
  }
}

/**
 * The text of a range that reaches outside a body, or null if it has none. What
 * is around bodies, such as names, is as the browser would copy it.
 */
function textAcrossBodies(range: Range): string | null {
  const content = range.cloneContents();
  indentFirstItems(content, range);
  const bodies = content.querySelectorAll(BODY);
  const selection = document.getSelection();
  if (bodies.length === 0 || !selection) return null;
  for (const body of bodies) {
    // A block, so what follows isn't on the line of a closing fence
    const text = document.createElement("div");
    text.style.whiteSpace = "pre";
    text.textContent = toMarkdown(body);
    body.replaceWith(text);
  }
  // Only text on the page can be selected, which lays it out as text
  const holder = document.createElement("div");
  holder.style.cssText = "position: fixed; opacity: 0";
  holder.append(content);
  document.body.append(holder);
  const selected = selection.getRangeAt(0);
  selection.selectAllChildren(holder);
  const text = selection.toString();
  selection.removeAllRanges();
  selection.addRange(selected);
  holder.remove();
  return text;
}

function toMarkdown(node: Node): string {
  if (node instanceof Text) return node.data;
  if (node instanceof HTMLElement && node.dataset.mdText !== undefined) {
    return node.dataset.mdText;
  }
  let text = "";
  let isAfterBlock = false;
  for (const child of node.childNodes) {
    const gap = child instanceof HTMLElement ? child.dataset.mdGap : undefined;
    if (gap !== undefined && isAfterBlock) text += "\n".repeat(1 + Number(gap));
    text += toMarkdown(child);
    isAfterBlock = gap !== undefined;
  }
  return withMarks(node, text);
}

/** Adds what an element's Markdown has besides its content. */
function withMarks(node: Node, text: string): string {
  if (!(node instanceof HTMLElement)) return text;
  const { mdBefore = "", mdAfter = "", mdIndent = "" } = node.dataset;
  // Without spaces on blank lines
  const indented = text.replaceAll(/\n(.?)/gu, (_, next: string) =>
    next === "" ? `\n${mdIndent.trimEnd()}` : `\n${mdIndent}${next}`
  );
  const content = node.matches("td, th")
    ? indented.replaceAll("|", String.raw`\|`)
    : indented;
  return mdBefore + content + mdAfter;
}
