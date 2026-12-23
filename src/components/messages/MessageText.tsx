import { Copy } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { copyToClipboard } from "@/lib/clipboard";
import { splitMessageLinks } from "@/lib/message-links";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";

/** A message's body, with its URLs as links. */
export function MessageText({ body }: { body: string }) {
  return splitMessageLinks(body).map(({ start, text, href }) =>
    href === undefined ? (
      text
    ) : (
      <MessageLink key={start} href={href} text={text} />
    )
  );
}

function MessageLink({ href, text }: { href: string; text: string }) {
  const { targetProps, menuProps, anchor, hasOpenedMenu } =
    useContextActionsMenu();
  return (
    <>
      <a
        {...targetProps}
        href={href}
        target="_blank"
        rel="noreferrer"
        // Breaks anywhere, so a long URL doesn't leave a gap by starting a line
        className="font-medium break-all underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {text}
      </a>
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
