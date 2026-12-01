import { resourceKey } from "@runelink/sdk";
import type { DmChannel } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { Users } from "lucide-react";
import { PresenceBadge, UserAvatar } from "@/components/members/UserAvatar";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { dmChannelsAtom } from "@/lib/dm-channels-store";
import { otherDmMembers, otherDmUserRef } from "@/lib/dm-display";
import { cn } from "@/lib/utils";

type DmAvatarProps = {
  dmChannel: DmChannel;
  // The background behind the avatar, which its badge and overlap cut into
  cutoutClassName: string;
};

/**
 * A one-to-one DM channel's other user, with their presence status, or a
 * group's first two other members, the first in front, once they are listed.
 * A group with one other member shows them alone.
 */
export function DmAvatar({ dmChannel, cutoutClassName }: DmAvatarProps) {
  const account = useAtomValue(authAtom, getActiveAccount);
  const members = useAtomValue(
    dmChannelsAtom,
    (state) => state.membersByDmChannelKey[resourceKey(dmChannel)]
  );
  if (dmChannel.kind === "one_to_one") {
    const userRef = otherDmUserRef(dmChannel, account);
    return (
      <div className="relative shrink-0">
        <UserAvatar userRef={userRef} />
        <PresenceBadge userRef={userRef} className={cutoutClassName} />
      </div>
    );
  }

  const [front, back] = otherDmMembers(members ?? [], account);
  if (front === undefined) {
    return (
      <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Users className="size-4" />
      </div>
    );
  }
  if (back === undefined) {
    return <UserAvatar userRef={front.user} />;
  }
  return (
    <div className="relative size-8 shrink-0">
      <UserAvatar
        userRef={back.user}
        className="absolute top-0 left-0 size-6 text-[10px]"
      />
      <div
        className={cn(
          "absolute -right-0.5 -bottom-0.5 rounded-full p-0.5",
          cutoutClassName
        )}
      >
        <UserAvatar userRef={front.user} className="size-6 text-[10px]" />
      </div>
    </div>
  );
}
