import { useAtomValue } from "@effect/atom-react";
import { LoaderCircle, Mic, MicOff, PhoneOff, Volume2 } from "lucide-react";
import { NavigationLink } from "@/components/NavigationLink";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  activeCallAtom,
  callStatusLabel,
  leaveCall,
  toggleMuted,
} from "@/lib/active-call";
import type { ActiveCall } from "@/lib/active-call";
import { getAppRoutePath } from "@/lib/app-route";
import type { VoiceServerChannel } from "@/lib/runelink-store-utils";
import { cn } from "@/lib/utils";
import { serverRefOf } from "@runelink/sdk";

/** Mutes the user and leaves the call. */
export function CallButtons({ call }: { call: ActiveCall }) {
  const muteLabel = call.isMuted ? "Unmute" : "Mute";
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant={call.isMuted ? "destructive" : "ghost"}
              size="icon-lg"
              className="rounded-full"
              aria-label={muteLabel}
              onClick={toggleMuted}
            />
          }
        >
          {call.isMuted ? <MicOff /> : <Mic />}
        </TooltipTrigger>
        <TooltipContent>{muteLabel}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="destructive"
              size="icon-lg"
              className="rounded-full"
              aria-label="Leave call"
              onClick={leaveCall}
            />
          }
        >
          <PhoneOff />
        </TooltipTrigger>
        <TooltipContent>Leave call</TooltipContent>
      </Tooltip>
    </div>
  );
}

/** The call that the user is in, wherever they are in the app. */
export function CallBar({
  onSelectChannel,
  className,
}: {
  onSelectChannel: (channel: VoiceServerChannel) => void;
  className?: string;
}) {
  const call = useAtomValue(activeCallAtom);
  if (call === null) return null;
  const { channel } = call;
  const status = callStatusLabel(call);
  return (
    <div
      className={cn(
        "flex items-center gap-2 border-t border-sidebar-border/80 px-4 py-3",
        className
      )}
    >
      <NavigationLink
        href={getAppRoutePath({
          screen: "channel",
          serverRef: serverRefOf(channel),
          channelId: channel.id,
        })}
        onNavigate={() => {
          onSelectChannel(channel);
        }}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-sm font-medium text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {status === null ? (
          <Volume2 className="size-4 shrink-0 text-primary" />
        ) : (
          <LoaderCircle
            role="img"
            aria-label={status}
            className="size-4 shrink-0 animate-spin"
          />
        )}
        <span className="truncate">{channel.title}</span>
      </NavigationLink>
      <CallButtons call={call} />
    </div>
  );
}
