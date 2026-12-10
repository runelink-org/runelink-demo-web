import type { DmChannel, UserRef } from "@runelink/sdk";
import { Users } from "lucide-react";
import { PresenceBadge, UserAvatar } from "@/components/members/UserAvatar";
import { cn } from "@/lib/utils";

type DmAvatarProps = {
  kind: DmChannel["kind"];
  // From `dmChannelDisplay`
  users: readonly UserRef[];
  // The background behind the avatar, which its badge and overlap cut into
  cutoutClassName: string;
  // Whether a one-to-one DM channel shows its user's presence status
  showsPresence?: boolean;
};

/**
 * A one-to-one DM channel's other user, with their presence status, or a
 * group's first two other members, the first in front, once they are listed.
 * A group with one other member shows them alone.
 */
export function DmAvatar({
  kind,
  users,
  cutoutClassName,
  showsPresence = true,
}: DmAvatarProps) {
  const [front, back] = users;
  if (front === undefined) {
    return (
      <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Users className="size-4" />
      </div>
    );
  }
  if (kind === "one_to_one") {
    return (
      <div className="relative shrink-0">
        <UserAvatar userRef={front} />
        {showsPresence ? (
          <PresenceBadge userRef={front} className={cutoutClassName} />
        ) : null}
      </div>
    );
  }
  if (back === undefined) {
    return <UserAvatar userRef={front} />;
  }
  return (
    <div className="relative size-8 shrink-0">
      <UserAvatar
        userRef={back}
        className="absolute top-0 left-0 size-6 text-[10px]"
      />
      <div
        className={cn(
          "absolute -right-0.5 -bottom-0.5 rounded-full p-0.5",
          cutoutClassName
        )}
      >
        <UserAvatar userRef={front} className="size-6 text-[10px]" />
      </div>
    </div>
  );
}
