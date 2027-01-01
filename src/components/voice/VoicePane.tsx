import { useAtomValue } from "@effect/atom-react";
import type { ServerChannel } from "@runelink/sdk";
import { ArrowLeft, Volume2 } from "lucide-react";
import { useState } from "react";
import { HeaderTitleButton } from "@/components/HeaderTitleButton";
import { MembersButton } from "@/components/members/MembersPane";
import { ChannelActionsMenu } from "@/components/sidebar/ChannelActionsMenu";
import { DeleteChannelDialog } from "@/components/sidebar/DeleteChannelDialog";
import { Button } from "@/components/ui/button";
import { CallButtons } from "@/components/voice/CallControls";
import { VoiceParticipants } from "@/components/voice/VoiceParticipants";
import { activeCallAtom, callStatusLabel, joinCall } from "@/lib/active-call";
import type { RequestEffect } from "@/lib/runelink-session";
import { sameResource } from "@/lib/runelink-store-utils";
import type { VoiceServerChannel } from "@/lib/runelink-store-utils";

/** A voice channel's call, which the server's members can join. */
export function VoicePane({
  channel,
  canManage,
  onDeselectChannel,
  onEditChannel,
  onDeleteChannel,
}: {
  channel: VoiceServerChannel;
  canManage: boolean;
  onDeselectChannel: () => void;
  onEditChannel: (channel: ServerChannel) => void;
  onDeleteChannel: (channel: ServerChannel) => RequestEffect<void>;
}) {
  const call = useAtomValue(activeCallAtom, (activeCall) =>
    activeCall !== null && sameResource(activeCall.channel, channel)
      ? activeCall
      : null
  );
  const [channelPendingDelete, setChannelPendingDelete] =
    useState<ServerChannel | null>(null);
  const status = call && callStatusLabel(call);

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
        <div className="flex min-h-9 min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="-ml-2 size-9 shrink-0 rounded-full sm:hidden"
              onClick={onDeselectChannel}
              aria-label="Back to channels"
            >
              <ArrowLeft className="size-4" />
            </Button>
            <Volume2 className="size-5 shrink-0 text-muted-foreground" />
            <h1 className="truncate text-xl font-semibold text-foreground">
              <HeaderTitleButton
                title={channel.title}
                onClick={() => {
                  onEditChannel(channel);
                }}
              />
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {call === null ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  joinCall(channel);
                }}
              >
                Join
              </Button>
            ) : (
              <CallButtons call={call} />
            )}
            <ChannelActionsMenu
              channel={channel}
              canDeleteChannel={canManage}
              // Like the button for the members beside it
              className="size-9 rounded-full text-foreground hover:bg-muted hover:text-foreground aria-expanded:bg-muted dark:hover:bg-muted/50"
              forceVisible
              onEditChannel={onEditChannel}
              onDeleteChannel={setChannelPendingDelete}
            />
            <MembersButton />
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background px-4 py-4 sm:px-6">
        <p
          role="status"
          className="px-2 text-sm text-muted-foreground not-empty:pb-2"
        >
          {status}
        </p>
        <VoiceParticipants
          channel={channel}
          empty={
            call === null ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                No one is here yet.
              </p>
            ) : null
          }
        />
      </div>
      <DeleteChannelDialog
        channel={channelPendingDelete}
        onOpenChange={(open) => {
          if (!open) setChannelPendingDelete(null);
        }}
        onDeleteChannel={onDeleteChannel}
      />
    </section>
  );
}
