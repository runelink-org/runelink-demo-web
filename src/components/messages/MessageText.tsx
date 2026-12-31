import { Copy } from "lucide-react";
import { NavigationLink } from "@/components/NavigationLink";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { getAppRoutePath, parseAppLink } from "@/lib/app-route";
import { useLinkPrefetch } from "@/lib/channel-prefetch";
import { copyToClipboard } from "@/lib/clipboard";
import { blockText, inlineText, parseMarkdown } from "@/lib/markdown";
import type {
  Alignment,
  Block,
  Checkbox,
  Inline,
  ListItem,
  TableCell,
  TableRow,
} from "@/lib/markdown";
import { OpenLinkContext } from "@/lib/open-link-context";
import { ToggleCheckboxContext } from "@/lib/toggle-checkbox-context";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { cn } from "@/lib/utils";
import { Fragment, createElement, memo, useContext, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { CopyCodeButton } from "./CopyCodeButton";
import type { CodePiece } from "./highlight-worker";
import { useHighlightedCode } from "./use-highlighted-code";

// Columns are at least as wide as their longest word, even where text and URLs
// may otherwise break anywhere
const TABLE_CELL =
  "h-9 max-w-96 px-3 py-1.5 text-left align-top wrap-break-word [&_a]:[word-break:normal]";

// Like the ones in forms. Messages can have many, and an SVG in each is slow.
const LIST_CHECKBOX =
  "relative inline-block size-4 rounded-[4px] border align-middle selection:bg-transparent";

// How each kind of Markdown looks. Rows have a muted background on hover, so
// backgrounds here are see-through to stand out from it too.
const STYLES = {
  quote: "my-1 border-l-3 border-muted-foreground/35 pl-3",
  // Safari doesn't announce lists with a style of none
  list: "my-1 [li>&]:my-0 list-[''] pl-6",
  // As tall as its marker, even with nothing else to show. Only what is in it
  // wraps, so a long word doesn't leave the marker on a line of its own.
  listItem: "relative min-h-6 text-nowrap *:text-wrap",
  // In line with the item's text, so selecting from beside it starts with them,
  // or out of flow to share a line with a block that starts the item. Browsers
  // highlight a space after them, which the padding makes room for.
  listMarker:
    "absolute -ml-12 inline-block w-12 text-right align-top text-muted-foreground has-[+span]:static",
  listNumber: "pr-1 tabular-nums",
  // As large as the browser's own
  listBullet: "pr-1.5 text-xl leading-6",
  listUnchecked: `${LIST_CHECKBOX} border-muted-foreground`,
  listChecked: `${LIST_CHECKBOX} border-primary bg-primary before:absolute before:inset-0 before:bg-primary-foreground before:mask-check before:forced-color-adjust-none forced-colors:before:bg-[CanvasText]`,
  // Easier to press, up to the ones above and below
  listCheckboxButton:
    "cursor-pointer after:absolute after:-inset-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
  codeBlock:
    "group/code relative my-1.5 rounded-xl border border-border/70 bg-background/60",
  // Fades wherever the copy button shows, and its end can scroll out from under
  // the button
  codeText:
    "overflow-x-auto py-2 pr-11 pl-3 font-mono text-[13px] leading-5 group-hover/code:mask-under-copy peer-focus-visible/copy:mask-under-copy peer-data-copied/copy:mask-under-copy pointer-coarse:mask-under-copy",
  table:
    "my-1.5 w-fit max-w-full overflow-x-auto rounded-xl border border-border/70 bg-background/60",
  th: `${TABLE_CELL} bg-foreground/5 font-semibold text-foreground`,
  td: `${TABLE_CELL} border-t border-border/70`,
  code: "rounded-md box-decoration-clone bg-foreground/8 px-1 py-0.5 font-mono text-[13px] leading-none",
  strong: "font-semibold text-foreground",
  emphasis: "italic",
  underline: "underline underline-offset-2",
  strikethrough: "line-through",
  spoiler:
    "rounded-md box-decoration-clone bg-foreground/8 px-0.5 outline-none",
  hiddenSpoiler:
    "cursor-pointer rounded-md box-decoration-clone bg-foreground/25 px-0.5 hover:bg-foreground/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
  // Breaks anywhere, so a long URL doesn't leave a gap by starting a line
  link: "font-medium break-all underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
};

// Cells with more text than this don't get as narrow as one word, so tables with
// them scroll on small screens instead
const LONG_CELL_LENGTH = 30;

// Below the headings of the page
const HEADINGS = [
  ["h3", "mt-3 mb-1 text-xl leading-7 font-semibold text-foreground"],
  ["h4", "mt-3 mb-1 text-lg leading-7 font-semibold text-foreground"],
  ["h5", "mt-2 mb-1 text-base leading-6 font-semibold text-foreground"],
] as const;

const STYLE_TAGS = {
  strong: "strong",
  emphasis: "em",
  underline: "u",
  strikethrough: "s",
} as const;

/**
 * A message's body, with its Markdown and URLs. Text is bare rather than in
 * paragraphs, so what follows a message continues its last line.
 */
export const MessageText = memo(MessageTextContent);

function MessageTextContent({ body }: { body: string }) {
  // Editing a message hides its spoilers again, unless only checkboxes changed
  return (
    <div
      key={body.replaceAll(/\[[Xx]\]/gu, "[ ]")}
      data-md-body
      className="contents"
    >
      {renderBlocks(parseMarkdown(body))}
    </div>
  );
}

// Only checkboxes change without mounting again, so content needs no keys
function withoutKeys(children: ReactNode[]): ReactNode {
  return createElement(Fragment, null, ...children);
}

function renderBlocks(blocks: Block[]): ReactNode {
  return withoutKeys(blocks.map(renderBlock));
}

function renderInlines(nodes: Inline[]): ReactNode {
  return withoutKeys(nodes.map(renderInline));
}

function renderBlock(block: Block): ReactNode {
  const { gap } = block;
  switch (block.type) {
    case "paragraph": {
      return <span data-md-gap={gap}>{renderInlines(block.children)}</span>;
    }
    case "heading": {
      const [Tag, style] = HEADINGS[block.level - 1] ?? HEADINGS[2];
      return (
        <Tag className={style} data-md-gap={gap} data-md-before={block.mark}>
          {renderInlines(block.children)}
        </Tag>
      );
    }
    case "code": {
      const { text, language } = block;
      return (
        <div
          className={STYLES.codeBlock}
          data-md-gap={gap}
          data-md-before={`\`\`\`${language}\n`}
          data-md-after={"\n```"}
        >
          {/* Its highlighting is of the code it mounted with */}
          <CodeBlock key={text} text={text} language={language} />
        </div>
      );
    }
    case "quote": {
      return (
        <blockquote
          className={STYLES.quote}
          data-md-gap={gap}
          data-md-before="> "
          data-md-indent="> "
        >
          {renderBlocks(block.children)}
        </blockquote>
      );
    }
    case "table": {
      const { header, alignments, rows } = block;
      return (
        <div className={STYLES.table} data-md-gap={gap}>
          {/* Collapsing its borders is slow with many columns */}
          <table className="border-separate border-spacing-0">
            <tbody>
              {renderTableRow("th", header, alignments)}
              {withoutKeys(
                rows.map((row) => renderTableRow("td", row, alignments))
              )}
            </tbody>
          </table>
        </div>
      );
    }
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag className={STYLES.list} data-md-gap={gap}>
          {withoutKeys(block.items.map(renderListItem))}
        </Tag>
      );
    }
  }
}

function renderListItem(item: ListItem): ReactNode {
  const { number, mark, checkbox, children } = item;
  return (
    <li
      value={number}
      className={STYLES.listItem}
      data-md-gap={0}
      data-md-indent={" ".repeat(mark.length)}
    >
      {/* Text, since browsers don't select their own markers */}
      <span
        className={cn(
          STYLES.listMarker,
          number === undefined ? STYLES.listBullet : STYLES.listNumber
        )}
        data-md-text={mark + (checkbox?.mark ?? "")}
      >
        {renderListMarker(item)}
      </span>
      {renderBlocks(children)}
    </li>
  );
}

function renderListMarker({
  number,
  checkbox,
  children: [content],
}: ListItem): ReactNode {
  if (number !== undefined) return `${number}.`;
  if (!checkbox) return "•";
  return <ListCheckbox {...checkbox} label={blockText(content)} />;
}

function ListCheckbox({
  isChecked,
  offset,
  label,
}: Checkbox & { label: string }) {
  const toggle = useContext(ToggleCheckboxContext);
  const toggleProps = toggle && {
    tabIndex: 0,
    onClick: () => {
      toggle(offset);
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== " ") return;
      // It would scroll
      event.preventDefault();
      if (!event.repeat) toggle(offset);
    },
  };
  return (
    // Not an input, since its text is there to be selected
    <span
      role="checkbox"
      aria-checked={isChecked}
      aria-readonly={!toggle}
      aria-label={label}
      className={`${isChecked ? STYLES.listChecked : STYLES.listUnchecked} ${toggle ? STYLES.listCheckboxButton : ""}`}
      {...toggleProps}
    >
      {"\u00A0"}
    </span>
  );
}

function renderTableRow(
  Tag: "td" | "th",
  { cells, end }: TableRow,
  alignments: (Alignment | undefined)[]
): ReactNode {
  return (
    <tr data-md-gap={0} data-md-after={end}>
      {withoutKeys(
        cells.map((cell, column) =>
          renderTableCell(Tag, cell, alignments[column])
        )
      )}
    </tr>
  );
}

function renderTableCell(
  Tag: "td" | "th",
  { mark, children }: TableCell,
  textAlign: Alignment | undefined
): ReactNode {
  return (
    <Tag
      className={
        inlineText(children).length > LONG_CELL_LENGTH
          ? `${STYLES[Tag]} min-w-40`
          : STYLES[Tag]
      }
      style={{ textAlign }}
      data-md-before={mark}
    >
      {renderInlines(children)}
    </Tag>
  );
}

function renderInline(node: Inline): ReactNode {
  if (typeof node === "string") return node;
  switch (node.type) {
    case "code": {
      const { mark, text } = node;
      // Separates its mark from backticks in the code
      const space = /^`|`$/u.test(text) ? " " : "";
      return (
        <code
          className={STYLES.code}
          data-md-before={mark + space}
          data-md-after={space + mark}
        >
          {text}
        </code>
      );
    }
    case "escape": {
      return <span data-md-before={"\\"}>{node.text}</span>;
    }
    case "url": {
      return <MessageLink href={node.href}>{node.text}</MessageLink>;
    }
    case "link": {
      const { href, children } = node;
      return (
        <span data-md-before="[" data-md-after={`](${href})`}>
          <MessageLink href={href}>{renderInlines(children)}</MessageLink>
        </span>
      );
    }
    case "spoiler": {
      const { mark, children } = node;
      return (
        <span data-md-before={mark} data-md-after={mark}>
          <Spoiler>{renderInlines(children)}</Spoiler>
        </span>
      );
    }
    case "strong":
    case "emphasis":
    case "underline":
    case "strikethrough": {
      const { type, mark, children } = node;
      const Tag = STYLE_TAGS[type];
      return (
        <Tag
          className={STYLES[type]}
          data-md-before={mark}
          data-md-after={mark}
        >
          {renderInlines(children)}
        </Tag>
      );
    }
  }
}

function CodeBlock({ text, language }: { text: string; language: string }) {
  const highlighted = useHighlightedCode(text, language);
  return (
    <>
      <CopyCodeButton code={text} />
      <pre className={STYLES.codeText}>
        <code>
          {highlighted ? withoutKeys(highlighted.map(renderCodePiece)) : text}
        </code>
      </pre>
    </>
  );
}

function renderCodePiece({ text, color }: CodePiece): ReactNode {
  return color === undefined ? text : <span style={{ color }}>{text}</span>;
}

function Spoiler({ children }: { children: ReactNode }) {
  const [isShown, setIsShown] = useState(false);
  function reveal(event: KeyboardEvent | MouseEvent) {
    // Space would scroll
    event.preventDefault();
    setIsShown(true);
  }
  const hiddenProps = {
    role: "button",
    "aria-label": "Show spoiler",
    onClick: reveal,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") reveal(event);
    },
  };
  // The same element once shown, so it keeps its focus and size
  return (
    <span
      tabIndex={isShown ? -1 : 0}
      className={isShown ? STYLES.spoiler : STYLES.hiddenSpoiler}
      {...(isShown ? {} : hiddenProps)}
    >
      {/* Its links and text can't be used while hidden */}
      <span className={isShown ? undefined : "invisible"}>{children}</span>
    </span>
  );
}

function MessageLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  const { targetProps, menuProps, anchor, hasOpenedMenu } =
    useContextActionsMenu();
  const openLink = useContext(OpenLinkContext);
  const route = parseAppLink(href);
  const prefetchProps = useLinkPrefetch(route);
  return (
    <>
      {route !== null && openLink !== null ? (
        <NavigationLink
          {...targetProps}
          {...prefetchProps}
          // Keeps new tabs in the app this one is running from too
          href={getAppRoutePath(route)}
          onNavigate={() => {
            openLink(route);
          }}
          className={STYLES.link}
        >
          {children}
        </NavigationLink>
      ) : (
        <a
          {...targetProps}
          href={href}
          target="_blank"
          rel="noreferrer"
          className={STYLES.link}
        >
          {children}
        </a>
      )}
      {hasOpenedMenu ? (
        <DropdownMenu {...menuProps}>
          <DropdownMenuContent
            anchor={anchor}
            sideOffset={0}
            className="w-36"
            aria-label="Link actions"
          >
            <DropdownMenuItem
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={() => {
                void copyToClipboard(href, "Copied link.");
              }}
            >
              <Copy className="size-4" />
              <span className="font-medium">Copy Link</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  );
}
