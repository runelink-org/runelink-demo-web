import { useAtomValue } from "@effect/atom-react";
import { voiceChannelRefOf } from "@runelink/sdk";
import type { CallParticipant } from "@runelink/sdk";
import { MicOff } from "lucide-react";
import { UserAvatar } from "@/components/members/UserAvatar";
import { callsAtom, selectCallParticipants } from "@/lib/calls-store";
import { useProfileActions } from "@/lib/profile-actions-context";
import type { VoiceServerChannel } from "@/lib/runelink-store-utils";
import { useUserName } from "@/lib/use-user-name";
import { cn } from "@/lib/utils";

function VoiceParticipant({
  participant,
  isCompact,
}: {
  participant: CallParticipant;
  isCompact: boolean;
}) {
  const { openCard } = useProfileActions();
  const { user_ref: userRef, is_muted: isMuted } = participant;
  return (
    <li>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={(event) => {
          openCard({ userRef }, event.currentTarget);
        }}
        className={cn(
          "flex w-full min-w-0 cursor-pointer items-center rounded-xl text-left text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          isCompact
            ? "gap-2 px-2 py-1 text-sidebar-foreground/80 hover:bg-primary/6 dark:hover:bg-muted/60"
            : "gap-3 px-2 py-2 hover:bg-muted"
        )}
      >
        <UserAvatar
          userRef={userRef}
          className={isCompact ? "size-6 text-[10px]" : "size-10 text-sm"}
        />
        <span className="min-w-0 flex-1 truncate">{useUserName(userRef)}</span>
        {isMuted ? (
          <MicOff
            role="img"
            aria-label="Muted"
            className="size-4 shrink-0 text-muted-foreground"
          />
        ) : null}
      </button>
    </li>
  );
}

/** Who is in a voice channel's call, or `empty` if no one is. */
export function VoiceParticipants({
  channel,
  isCompact = false,
  empty = null,
}: {
  channel: VoiceServerChannel;
  // As beneath the channel in the sidebar
  isCompact?: boolean;
  empty?: React.ReactNode;
}) {
  const participants = useAtomValue(callsAtom, (state) =>
    selectCallParticipants(state, voiceChannelRefOf(channel))
  );
  if (participants.length === 0) return empty;
  return (
    <ul aria-label={`In ${channel.title}`}>
      {participants.map((participant) => (
        <VoiceParticipant
          key={participant.id}
          participant={participant}
          isCompact={isCompact}
        />
      ))}
    </ul>
  );
}
