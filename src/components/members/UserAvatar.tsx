import type { UserRef } from "@runelink/sdk";
import { UserRound } from "lucide-react";
import {
  initials,
  PRESENCE_STATUS_DISPLAY,
} from "@/components/members/member-display";
import { usePresenceStatus } from "@/components/members/use-presence-status";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useUserName } from "@/lib/use-user-name";
import { cn } from "@/lib/utils";

type UserAvatarProps = {
  userRef: UserRef;
  className?: string;
};

/** A user's picture, which is their initials until users have pictures. */
export function UserAvatar({ userRef, className }: UserAvatarProps) {
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 select-none items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary",
        className
      )}
    >
      {initials(useUserName(userRef))}
    </span>
  );
}

type DeletedUserAvatarProps = {
  className?: string;
  iconClassName?: string;
};

/** A deleted user's picture: a silhouette in a dashed outline. */
export function DeletedUserAvatar({
  className,
  iconClassName,
}: DeletedUserAvatarProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex size-8 shrink-0 select-none items-center justify-center rounded-full border-[1.5px] border-dashed border-muted-foreground/70 text-muted-foreground",
        className
      )}
    >
      <UserRound className={cn("size-4", iconClassName)} />
    </div>
  );
}

type PresenceBadgeProps = {
  userRef: UserRef;
  // Matches the background behind the badge, so that it cuts into the avatar
  className?: string;
};

/** A user's presence status, at the bottom right of their avatar. */
export function PresenceBadge({ userRef, className }: PresenceBadgeProps) {
  const status = PRESENCE_STATUS_DISPLAY[usePresenceStatus(userRef)];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={status.label}
            className={cn(
              "absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full text-muted-foreground transition-colors",
              className
            )}
          />
        }
      >
        <status.Icon className={cn("size-3", status.className)} />
      </TooltipTrigger>
      <TooltipContent>{status.label}</TooltipContent>
    </Tooltip>
  );
}
