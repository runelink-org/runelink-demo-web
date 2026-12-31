import type { ServerChannelId, ServerRef } from "@runelink/sdk";
import { ChevronRight, Users } from "lucide-react";
import { NavigationLink } from "@/components/NavigationLink";
import { getAppRoutePath } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";

/** Opens a channel's members from its settings, on mobile. */
export function MembersLink({
  serverRef,
  channelId,
  onOpenRoute,
}: {
  serverRef: ServerRef;
  channelId: ServerChannelId;
  onOpenRoute: (route: AppRoute) => void;
}) {
  const route: AppRoute = { screen: "channel-members", serverRef, channelId };
  return (
    <NavigationLink
      href={getAppRoutePath(route)}
      onNavigate={() => {
        onOpenRoute(route);
      }}
      className="flex items-center gap-3 rounded-2xl border border-border/60 bg-background/35 px-4 py-3 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:hidden"
    >
      <Users className="size-4 text-muted-foreground" />
      <span className="flex-1">Members</span>
      <ChevronRight className="size-4 text-muted-foreground" />
    </NavigationLink>
  );
}
