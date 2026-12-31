import { useAtomValue } from "@effect/atom-react";
import { threadTitle } from "@runelink/sdk";
import type { Message, ServerThread } from "@runelink/sdk";
import { MessageSquareText } from "lucide-react";
import { NavigationLink } from "@/components/NavigationLink";
import { getAppRoutePath } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import { useLinkPrefetch } from "@/lib/channel-prefetch";
import type { TextServerChannel } from "@/lib/runelink-store-utils";
import { formatTimestamp } from "@/lib/format-timestamp";
import { hourCycleAtom } from "@/lib/hour-cycle";
import type { HourCycle } from "@/lib/hour-cycle";
import { useStartedThread } from "@/lib/use-started-thread";

function threadSummary(thread: ServerThread, hourCycle: HourCycle): string {
  const count = thread.message_count;
  return [
    `${count} ${count === 1 ? "message" : "messages"}`,
    thread.latest_message === null
      ? null
      : `last ${formatTimestamp(thread.latest_message.created_at, hourCycle)}`,
    thread.archived_at === null ? null : "archived",
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

/** Links to the thread a message in a channel started, if it started one. */
export function ThreadStarterCard({
  channel,
  message,
  onOpenRoute,
}: {
  channel: TextServerChannel;
  message: Message;
  onOpenRoute: (route: AppRoute) => void;
}) {
  const hourCycle = useAtomValue(hourCycleAtom);
  const started = useStartedThread(channel, message);
  const prefetchProps = useLinkPrefetch(started?.route ?? null);
  if (started === null) return null;
  const { thread, route } = started;
  return (
    <NavigationLink
      {...prefetchProps}
      href={getAppRoutePath(route)}
      onNavigate={() => {
        onOpenRoute(route);
      }}
      className="mt-2 flex max-w-md min-w-0 items-center gap-3 rounded-xl border border-border/70 bg-background/60 px-3 py-2 text-sm transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <MessageSquareText className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0">
        {/* Without a title, it would only repeat the message above */}
        {thread?.title === null ? null : (
          <span className="block truncate font-medium text-foreground">
            {thread ? threadTitle(thread) : "Thread"}
          </span>
        )}
        <span className="block truncate text-xs text-muted-foreground">
          {thread ? threadSummary(thread, hourCycle) : "Open thread"}
        </span>
      </span>
    </NavigationLink>
  );
}
