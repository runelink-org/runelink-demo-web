import { serverRefOf } from "@runelink/sdk";
import type { ServerThread } from "@runelink/sdk";
import { DELETED_USER_NAME } from "@/components/members/member-display";
import { DeletedUserAvatar } from "@/components/members/UserAvatar";
import { MessageText } from "@/components/messages/MessageText";
import { NavigationLink } from "@/components/NavigationLink";
import { getAppRoutePath } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import type { TextServerChannel } from "@/lib/runelink-store-utils";

/**
 * The message a thread started from, at the start of the thread, which links
 * to it in its channel.
 */
export function ThreadStarterMessage({
  thread,
  channel,
  onOpenRoute,
}: {
  thread: ServerThread;
  channel: TextServerChannel;
  onOpenRoute: (route: AppRoute) => void;
}) {
  const starter = thread.starter_preview;
  if (thread.starter_message_id === null || starter === null) return null;
  const isDeleted = starter.deleted_at !== null;
  const route: AppRoute = {
    screen: "channel",
    serverRef: serverRefOf(channel),
    channelId: channel.id,
    // A deleted one can't be jumped to
    ...(isDeleted ? {} : { messageId: thread.starter_message_id }),
  };
  const link = (
    <NavigationLink
      href={getAppRoutePath(route)}
      onNavigate={() => {
        onOpenRoute(route);
      }}
      className="text-[11px] text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {`in #${channel.title}`}
    </NavigationLink>
  );
  if (isDeleted) {
    return (
      <div className="mx-px mb-3 flex items-center gap-2 px-3 py-1.5 pl-[64px] text-sm">
        <span className="italic text-muted-foreground">
          Original message was deleted
        </span>
        {link}
      </div>
    );
  }
  const authorName = starter.author?.name ?? DELETED_USER_NAME;
  return (
    <div className="mx-px mb-3 flex items-start gap-3 px-3 py-1.5">
      {starter.author ? (
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 select-none items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary"
        >
          {authorName.slice(0, 2).toUpperCase()}
        </span>
      ) : (
        <DeletedUserAvatar className="size-10" iconClassName="size-5" />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={
              starter.author
                ? "font-medium text-foreground"
                : "font-medium italic text-muted-foreground"
            }
          >
            {authorName}
          </span>
          {link}
        </div>
        <div className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-foreground/90">
          <MessageText body={starter.body} />
        </div>
      </div>
    </div>
  );
}
