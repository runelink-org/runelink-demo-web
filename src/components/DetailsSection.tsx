import { useAtomValue } from "@effect/atom-react";
import { formatTimestamp } from "@/lib/format-timestamp";
import { hourCycleAtom } from "@/lib/hour-cycle";

/** The facts of a server or DM channel, which can't be edited. */
export function DetailsSection({
  host,
  createdAt,
}: {
  host: string;
  createdAt: string;
}) {
  const hourCycle = useAtomValue(hourCycleAtom);
  const details = [
    { label: "Host", value: host },
    { label: "Created", value: formatTimestamp(createdAt, hourCycle) },
  ];
  return (
    <section>
      <h2 className="text-base font-semibold text-foreground">Details</h2>
      <dl className="mt-5 divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-background/35">
        {details.map(({ label, value }) => (
          <div
            key={label}
            className="grid gap-2 px-4 py-4 text-sm text-foreground sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-6 sm:px-5"
          >
            <dt className="font-medium">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
