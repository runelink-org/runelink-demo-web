import type { CapabilityIssue } from "@runelink/sdk";

export type ConnectionWarning = {
  label: string;
  // After "RuneLink web client", in the copied text
  summary: string;
  // With a stroke, which icons keep when their menu item is focused
  color: string;
  // What the host said, or the capabilities it can't use with this client
  details: string | readonly CapabilityIssue[];
};

const REASON_LABELS: Record<CapabilityIssue["reason"], string> = {
  "outdated-client": "Client needs updating",
  "outdated-host": "Host needs updating",
  missing: "Missing on the host",
  incompatible: "Incompatible versions",
  unknown: "Host versions unknown",
};

// Either side can support several versions of a capability
function versionList(versions: readonly string[] | null): readonly string[] {
  if (versions === null) return ["unknown"];
  return versions.length > 0 ? versions : ["none"];
}

export function groupCapabilityIssues(issues: readonly CapabilityIssue[]) {
  return Object.entries(REASON_LABELS)
    .map(([reason, label]) => ({
      label,
      issues: issues
        .filter((issue) => issue.reason === reason)
        .map((issue) => ({
          capability: issue.capability,
          client: versionList(issue.offeredVersions),
          host: versionList(issue.supportedVersions),
        })),
    }))
    .filter((group) => group.issues.length > 0);
}

/** The whole warning as text that makes sense on its own, such as to an agent. */
export function connectionWarningText(
  { summary, details }: ConnectionWarning,
  clientHost: string
): string {
  const sections =
    typeof details === "string"
      ? [details]
      : groupCapabilityIssues(details).map((group) =>
          [
            `${group.label}:`,
            ...group.issues.map(
              (issue) =>
                `- ${issue.capability}: client offers ${issue.client.join(", ")}; host supports ${issue.host.join(", ")}`
            ),
          ].join("\n")
        );
  return [`RuneLink web client (${clientHost}) ${summary}.`, ...sections].join(
    "\n\n"
  );
}
