import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type { DmChannel } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { memo } from "react";
import { DmAvatar } from "@/components/dms/DmAvatar";
import { useDmMembers } from "@/components/dms/use-dm-members";
import { RailLink } from "@/components/sidebar/RailLink";
import { Badge } from "@/components/ui/badge";
import { getAppRoutePath } from "@/lib/app-route";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { dmChannelsAtom } from "@/lib/dm-channels-store";
import { dmChannelDisplay } from "@/lib/dm-display";
import {
  readPositionsAtom,
  selectUnreadCount,
  showFirstUnread,
  sortByLatestMessage,
  unreadLabel,
} from "@/lib/read-positions-store";
import { useMessagePrefetch } from "@/lib/channel-prefetch";
import { usersAtom } from "@/lib/users-store";

// Memoized, since any read position that changes renders the list again
const UnreadDmRailLink = memo(UnreadDmRailLinkContent);

function UnreadDmRailLinkContent({
  dmChannel,
  unreadCount,
  onSelect,
}: {
  dmChannel: DmChannel;
  unreadCount: number;
  onSelect: (dmChannel: DmChannel) => void;
}) {
  const account = useAtomValue(authAtom, getActiveAccount);
  const { members } = useDmMembers(dmChannel);
  const userByRefKey = useAtomValue(usersAtom, (state) => state.userByRefKey);
  const { name, avatarUsers } = dmChannelDisplay(
    dmChannel,
    account,
    userByRefKey,
    members
  );
  const prefetchProps = useMessagePrefetch(dmChannel);
  return (
    <RailLink
      {...prefetchProps}
      label={name}
      href={getAppRoutePath({ screen: "dm", dmChannelRef: dmChannel })}
      isSelected={false}
      isUnread
      onSelect={() => {
        // Even if it's open and scrolled up
        showFirstUnread(resourceKey(textChannelRefOf(dmChannel)));
        onSelect(dmChannel);
      }}
      className="rounded-full border-transparent bg-transparent hover:border-transparent hover:bg-transparent"
    >
      {/* The DM sidebar's avatar at the rail's size */}
      <div className="[zoom:1.5]">
        <DmAvatar
          kind={dmChannel.kind}
          users={avatarUsers}
          cutoutClassName="bg-sidebar"
          showsPresence={false}
        />
      </div>
      <Badge className="absolute -right-1 -bottom-1 min-w-5 rounded-full bg-destructive px-1 font-bold text-white tabular-nums ring-[3px] ring-sidebar">
        {unreadLabel(unreadCount)}
      </Badge>
    </RailLink>
  );
}

/** The DMs with unread messages, latest message first, for the rail. */
export function UnreadDmRailLinks({
  onSelectDm,
}: {
  onSelectDm: (dmChannel: DmChannel) => void;
}) {
  const memberships = useAtomValue(
    dmChannelsAtom,
    (state) => state.memberships
  );
  const readPositions = useAtomValue(readPositionsAtom);
  const unreadDms = sortByLatestMessage(
    memberships ?? [],
    readPositions
  ).flatMap(({ dm_channel }) => {
    const unreadCount = selectUnreadCount(
      readPositions,
      textChannelRefOf(dm_channel)
    );
    return unreadCount > 0 ? [{ dmChannel: dm_channel, unreadCount }] : [];
  });
  return unreadDms.map(({ dmChannel, unreadCount }) => (
    <UnreadDmRailLink
      key={resourceKey(dmChannel)}
      dmChannel={dmChannel}
      unreadCount={unreadCount}
      onSelect={onSelectDm}
    />
  ));
}
