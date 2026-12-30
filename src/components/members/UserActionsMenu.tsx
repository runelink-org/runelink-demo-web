import { useAtomValue } from "@effect/atom-react";
import type { UserRef } from "@runelink/sdk";
import { Ellipsis, MessageCircle, UserRound } from "lucide-react";
import { useContext } from "react";
import type { ComponentProps, ReactNode } from "react";
import { IdIcon } from "@/components/icons/IdIcon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { accountStorageKey, sameUserRef } from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { copyToClipboard } from "@/lib/clipboard";
import { OpenDmContext } from "@/lib/open-dm-context";
import { useProfileActions } from "@/lib/profile-actions-context";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { useUserName } from "@/lib/use-user-name";

export type UserActionsMenuProps = {
  contextMenu?: ReturnType<typeof useContextActionsMenu>;
  contextOnly?: boolean;
  // Focuses the menu's button when it mounts in place of one that had focus
  autoFocus?: boolean;
  userRef: UserRef;
  canMessage: boolean;
  // Where it already shows
  hidesProfile?: boolean;
  // Items for where the user is, after those for any user
  children?: ReactNode;
};

/** The button of a user's menu, without the menu. */
export function UserMenuButton({
  userRef,
  ...props
}: ComponentProps<"button"> & { userRef: UserRef }) {
  const name = useUserName(userRef);
  return (
    <button
      type="button"
      className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground/55 transition hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      aria-label={`Open ${name} menu`}
      {...props}
    >
      <Ellipsis className="size-4" />
    </button>
  );
}

/** The menu of any user. */
export function UserActionsMenu({
  contextMenu,
  contextOnly = false,
  autoFocus = false,
  userRef,
  canMessage,
  hidesProfile = false,
  children,
}: UserActionsMenuProps) {
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const openDm = useContext(OpenDmContext);
  const { openFull } = useProfileActions();
  const isActiveAccount = sameUserRef(activeAccount, userRef);
  const userId = accountStorageKey(userRef);

  return (
    <DropdownMenu {...contextMenu?.menuProps}>
      {contextOnly ? null : (
        <DropdownMenuTrigger
          render={<UserMenuButton userRef={userRef} autoFocus={autoFocus} />}
        />
      )}
      <DropdownMenuContent
        anchor={contextMenu?.anchor}
        align={contextMenu?.anchor ? "start" : "end"}
        sideOffset={contextMenu?.anchor ? 0 : 8}
        className="w-60"
      >
        {hidesProfile ? null : (
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              openFull({ userRef });
            }}
          >
            <UserRound className="size-4" />
            <span className="font-medium">Profile</span>
          </DropdownMenuItem>
        )}
        {openDm && canMessage && !isActiveAccount ? (
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              openDm(userRef);
            }}
          >
            <MessageCircle className="size-4" />
            <span className="font-medium">Message</span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={() => {
            void copyToClipboard(
              userId,
              `Copied user ID: ${userId}`,
              "Failed to copy user ID."
            );
          }}
        >
          <IdIcon className="size-4" />
          <span className="font-medium">Copy User ID</span>
        </DropdownMenuItem>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
