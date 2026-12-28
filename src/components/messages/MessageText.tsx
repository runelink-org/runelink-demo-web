import { Copy } from "lucide-react";
import { NavigationLink } from "@/components/NavigationLink";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { getAppRoutePath, parseAppLink } from "@/lib/app-route";
import { copyToClipboard } from "@/lib/clipboard";
import { parseMarkdown } from "@/lib/markdown";
import type { Block, Inline, ListItem } from "@/lib/markdown";
import { OpenLinkContext } from "@/lib/open-link-context";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { Fragment, createElement, memo, useContext, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import type { CodePiece } from "./highlight-worker";
import { useHighlightedCode } from "./use-highlighted-code";

// How each kind of Markdown looks. Rows have a muted background on hover, so
// backgrounds here are see-through to stand out from it too.
const STYLES = {
  h1: "mt-3 mb-1 text-xl leading-7 font-semibold text-foreground",
  h2: "mt-3 mb-1 text-lg leading-7 font-semibold text-foreground",
  h3: "mt-2 mb-1 text-base leading-6 font-semibold text-foreground",
  quote: "my-1 border-l-3 border-muted-foreground/35 pl-3",
  ul: "my-1 [li>&]:my-0 list-disc pl-6 marker:text-muted-foreground",
  ol: "my-1 [li>&]:my-0 list-decimal pl-6 marker:text-muted-foreground",
  codeBlock:
    "my-1.5 overflow-x-auto rounded-xl border border-border/70 bg-background/60 px-3 py-2 font-mono text-[13px] leading-5",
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
  // Editing a message hides its spoilers again
  return <Fragment key={body}>{renderBlocks(parseMarkdown(body))}</Fragment>;
}

// An edited body mounts again, so its content needs no keys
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
  switch (block.type) {
    case "paragraph": {
      return renderInlines(block.children);
    }
    case "heading": {
      const content = renderInlines(block.children);
      // Below the headings of the page
      if (block.level === 1) return <h3 className={STYLES.h1}>{content}</h3>;
      if (block.level === 2) return <h4 className={STYLES.h2}>{content}</h4>;
      return <h5 className={STYLES.h3}>{content}</h5>;
    }
    case "code": {
      return <CodeBlock code={block.text} language={block.language} />;
    }
    case "quote": {
      return (
        <blockquote className={STYLES.quote}>
          {renderBlocks(block.children)}
        </blockquote>
      );
    }
    case "list": {
      const items = withoutKeys(block.items.map(renderListItem));
      return block.ordered ? (
        <ol className={STYLES.ol}>{items}</ol>
      ) : (
        <ul className={STYLES.ul}>{items}</ul>
      );
    }
  }
}

function renderListItem({ number, children }: ListItem): ReactNode {
  return <li value={number}>{renderBlocks(children)}</li>;
}

function renderInline(node: Inline): ReactNode {
  if (typeof node === "string") return node;
  switch (node.type) {
    case "code": {
      return <code className={STYLES.code}>{node.text}</code>;
    }
    case "url": {
      return <MessageLink href={node.href}>{node.text}</MessageLink>;
    }
    case "link": {
      return (
        <MessageLink href={node.href}>
          {renderInlines(node.children)}
        </MessageLink>
      );
    }
    case "spoiler": {
      return <Spoiler>{renderInlines(node.children)}</Spoiler>;
    }
    case "strong":
    case "emphasis":
    case "underline":
    case "strikethrough": {
      const Tag = STYLE_TAGS[node.type];
      return (
        <Tag className={STYLES[node.type]}>{renderInlines(node.children)}</Tag>
      );
    }
  }
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const highlighted = useHighlightedCode(code, language);
  return (
    <pre className={STYLES.codeBlock}>
      <code>
        {highlighted ? withoutKeys(highlighted.map(renderCodePiece)) : code}
      </code>
    </pre>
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
  return (
    <>
      {route !== null && openLink !== null ? (
        <NavigationLink
          {...targetProps}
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
