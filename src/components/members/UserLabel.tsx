import type { UserRef } from "@runelink/sdk";
import type { ReactNode } from "react";
import { accountStorageKey } from "@/lib/account-storage";
import { useUserName } from "@/lib/use-user-name";
import { cn } from "@/lib/utils";

/** A user's name above their username, as display names aren't unique. */
export function UserLabel({
  userRef,
  className,
  children,
}: {
  userRef: UserRef;
  className?: string;
  // After the name
  children?: ReactNode;
}) {
  return (
    <span className={cn("block min-w-0 flex-1 text-foreground", className)}>
      <span className="block truncate text-sm font-medium">
        {useUserName(userRef)}
        {children}
      </span>
      <span className="block truncate text-xs text-muted-foreground">
        {accountStorageKey(userRef)}
      </span>
    </span>
  );
}
