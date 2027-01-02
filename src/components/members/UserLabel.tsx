import type { UserRef } from "@runelink/sdk";
import type { ComponentProps, ReactNode } from "react";
import { accountStorageKey } from "@/lib/account-storage";
import { useUserName } from "@/lib/use-user-name";
import { cn } from "@/lib/utils";

/** A user's name above their username, as display names aren't unique. */
export function UserLabel({
  userRef,
  className,
  nameButton,
  children,
}: {
  userRef: UserRef;
  className?: string;
  // Makes the name a button
  nameButton?: ComponentProps<"button">;
  // After the name
  children?: ReactNode;
}) {
  const name = (
    <>
      {useUserName(userRef)}
      {children}
    </>
  );
  return (
    <span className={cn("block min-w-0 flex-1 text-foreground", className)}>
      {nameButton === undefined ? (
        <span className="block truncate text-sm font-medium">{name}</span>
      ) : (
        <button
          type="button"
          className="block max-w-full cursor-pointer truncate rounded-sm text-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          {...nameButton}
        >
          {name}
        </button>
      )}
      <span className="block truncate text-xs text-muted-foreground">
        {accountStorageKey(userRef)}
      </span>
    </span>
  );
}
