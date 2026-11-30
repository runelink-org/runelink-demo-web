import type { ServerChannel } from "@runelink/sdk";
import { Hash } from "lucide-react";
import { useEffect, useRef } from "react";
import { ChannelActionsMenu } from "@/components/sidebar/ChannelActionsMenu";
import { SidebarRow } from "@/components/sidebar/SidebarRow";
import { getAppRoutePath } from "@/lib/app-route";
import { serverRefOf, textChannelRefOf } from "@runelink/sdk";
import type { TextServerChannel } from "@/lib/runelink-store-utils";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { getState } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { sameUserRef } from "@/lib/account-storage";
import { fetchMessagesByTextChannel } from "@/lib/messages-store";
import { connectionAtom } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import * as Effect from "effect/Effect";

const PREFETCH_DELAY_MS = 150;

type ChannelListItemProps = {
  channel: TextServerChannel;
  isSelected: boolean;
  canDeleteChannel: boolean;
  onSelect: (channel: ServerChannel) => void;
  onDeleteChannel: (channel: ServerChannel) => void;
  onEditChannel: (channel: ServerChannel) => void;
};

export function ChannelListItem({
  channel,
  isSelected,
  canDeleteChannel,
  onSelect,
  onDeleteChannel,
  onEditChannel,
}: ChannelListItemProps) {
  // Cancel the long press as soon as the tree starts a drag at 5px.
  const contextMenu = useContextActionsMenu(5);
  const prefetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function cancelPrefetch() {
    if (prefetchTimer.current !== null) {
      clearTimeout(prefetchTimer.current);
      prefetchTimer.current = null;
    }
  }
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Cancel prefetch for the previous host or channel when the item is reused.
  useEffect(() => cancelPrefetch, [channel.id, channel.host]);

  function prefetch() {
    cancelPrefetch();
    const account = authAtom.pipe(getState, getActiveAccount);
    const connection = getState(connectionAtom);
    if (
      !account ||
      connection.status !== "connected" ||
      !sameUserRef(account, connection.connectedAccount)
    ) {
      return;
    }

    void runPromise(
      fetchMessagesByTextChannel(textChannelRefOf(channel)).pipe(
        // Opening the channel retries a failed background fetch.
        Effect.ignore
      )
    );
  }
  return (
    <SidebarRow
      menuTarget={contextMenu}
      icon={Hash}
      label={channel.title}
      isSelected={isSelected}
      href={getAppRoutePath({
        screen: "channel",
        serverRef: serverRefOf(channel),
        channelId: channel.id,
      })}
      onNavigate={() => {
        cancelPrefetch();
        onSelect(channel);
      }}
      onPointerEnter={(event) => {
        if (event.pointerType !== "mouse") return;
        cancelPrefetch();
        prefetchTimer.current = setTimeout(prefetch, PREFETCH_DELAY_MS);
      }}
      onPointerLeave={cancelPrefetch}
      onPointerDown={cancelPrefetch}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) prefetch();
      }}
      onBlur={cancelPrefetch}
      menu={
        <ChannelActionsMenu
          contextMenu={contextMenu}
          channel={channel}
          canDeleteChannel={canDeleteChannel}
          className="absolute top-1/2 right-2 -translate-y-1/2"
          onDeleteChannel={onDeleteChannel}
          onEditChannel={onEditChannel}
        />
      }
    />
  );
}
