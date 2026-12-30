import type { UserRef } from "@runelink/sdk";
import type { ReactNode } from "react";
import { initials } from "@/components/members/member-display";
import { PresenceBadge } from "@/components/members/UserAvatar";
import { accountStorageKey } from "@/lib/account-storage";
import { cn } from "@/lib/utils";

type ProfileViewProps = {
  userRef: UserRef;
  name: string;
  isLarge?: boolean;
  // Not of messages with a profile, which aren't from who it shows
  showsPresence?: boolean;
  // Beside the username
  badge?: ReactNode;
  // In the banner's corner
  actions?: ReactNode;
  // Opens the full profile from the picture and name
  onOpen?: () => void;
  children?: ReactNode;
};

/** A profile's banner, picture, and names, above what else it shows. */
export function ProfileView({
  userRef,
  name,
  isLarge = false,
  showsPresence = false,
  badge,
  actions,
  onOpen,
  children,
}: ProfileViewProps) {
  const picture = (
    <span
      className={cn(
        "flex items-center justify-center rounded-full bg-primary/10 font-semibold text-primary select-none",
        isLarge ? "size-28 text-4xl" : "size-20 text-2xl"
      )}
    >
      {initials(name)}
    </span>
  );
  const nameClassName = cn(
    "max-w-full font-bold break-words text-foreground",
    isLarge ? "text-2xl" : "text-xl leading-6"
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <div
        className={cn(
          "relative shrink-0 bg-linear-to-br from-primary/45 to-primary/20",
          isLarge ? "h-32" : "h-24"
        )}
      >
        {actions === undefined ? null : (
          <div className="absolute top-2 right-2 flex items-center rounded-xl bg-popover/70">
            {actions}
          </div>
        )}
      </div>
      <div
        className={cn(
          "flex min-h-0 flex-col",
          isLarge ? "px-4 pb-5 sm:px-6" : "px-4 pb-4"
        )}
      >
        <div
          className={cn(
            "relative w-fit shrink-0 rounded-full bg-popover p-1.5",
            isLarge ? "-mt-16 -ml-1.5" : "-mt-12 -ml-1.5"
          )}
        >
          {onOpen ? (
            <button
              type="button"
              onClick={onOpen}
              aria-label={`View ${name}'s full profile`}
              className="block cursor-pointer rounded-full transition hover:brightness-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {picture}
            </button>
          ) : (
            picture
          )}
          {showsPresence ? (
            <PresenceBadge
              userRef={userRef}
              className={cn(
                "bg-popover",
                isLarge
                  ? "right-1.5 bottom-1.5 size-9 [&_svg]:size-6"
                  : "right-0.5 bottom-0.5 size-7 [&_svg]:size-4"
              )}
            />
          ) : null}
        </div>
        <div className="mt-2 shrink-0">
          {onOpen ? (
            <button
              type="button"
              onClick={onOpen}
              className={cn(
                nameClassName,
                "cursor-pointer text-left hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              )}
            >
              {name}
            </button>
          ) : (
            <p className={nameClassName}>{name}</p>
          )}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 text-sm break-all text-foreground/80">
              {accountStorageKey(userRef)}
            </span>
            {badge}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
