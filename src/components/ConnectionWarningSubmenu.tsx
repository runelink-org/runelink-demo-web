import { Check, Copy, TriangleAlert } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import type { ConnectionWarning } from "@/lib/connection-warning";
import {
  connectionWarningText,
  groupCapabilityIssues,
} from "@/lib/connection-warning";
import { useCopied } from "@/lib/use-copied";
import { cn } from "@/lib/utils";

export function ConnectionWarningSubmenu({
  warning,
}: {
  warning: ConnectionWarning;
}) {
  const { details } = warning;
  const { isCopied, copy } = useCopied(
    connectionWarningText(warning, window.location.host)
  );
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="cursor-pointer">
        <TriangleAlert className={warning.color} />
        {warning.label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-80 max-w-(--available-width) p-2.5 text-xs">
        <DropdownMenuItem
          closeOnClick={false}
          aria-label={isCopied ? "Copied" : "Copy details"}
          className={cn(
            buttonVariants({ variant: "ghost", size: "icon-xs" }),
            "text-muted-foreground absolute top-1.5 right-1.5 cursor-pointer"
          )}
          onClick={copy}
        >
          {isCopied ? <Check /> : <Copy />}
        </DropdownMenuItem>
        {typeof details === "string" ? (
          <p className="text-muted-foreground pr-6 wrap-anywhere">{details}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {groupCapabilityIssues(details).map((group) => (
              <table
                key={group.label}
                className="w-full table-fixed text-left tabular-nums"
              >
                <caption className="pr-6 text-left text-sm font-medium">
                  {group.label}
                </caption>
                <thead className="text-muted-foreground">
                  <tr>
                    <th aria-label="Capability" />
                    <th className="w-20 py-0.5 font-normal">Client</th>
                    <th className="w-20 py-0.5 font-normal">Host</th>
                  </tr>
                </thead>
                <tbody className="text-muted-foreground align-top">
                  {group.issues.map((issue) => (
                    <tr key={issue.capability}>
                      <th
                        scope="row"
                        className="text-foreground py-0.5 pr-2 font-normal wrap-anywhere"
                      >
                        {issue.capability}
                      </th>
                      <VersionsCell versions={issue.client} />
                      <VersionsCell versions={issue.host} />
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function VersionsCell({ versions }: { versions: readonly string[] }) {
  return (
    <td className="py-0.5">
      {versions.map((version) => (
        <div key={version}>{version}</div>
      ))}
    </td>
  );
}
