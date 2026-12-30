import type { UserRef } from "@runelink/sdk";
import type { ReactNode } from "react";
import { PRESENCE_STATUS_DISPLAY } from "@/components/members/member-display";
import { UserActionsMenu } from "@/components/members/UserActionsMenu";
import { usePresenceStatus } from "@/components/members/use-presence-status";
import { useProfileActions } from "@/lib/profile-actions-context";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { useUserName } from "@/lib/use-user-name";

/** Opens the profile of a one-to-one DM channel's other user. */
export function DmUserAvatarButton({
  userRef,
  children,
}: {
  userRef: UserRef;
  children: ReactNode;
}) {
  const contextMenu = useContextActionsMenu();
  const { openCard } = useProfileActions();
  const name = useUserName(userRef);
  const status = PRESENCE_STATUS_DISPLAY[usePresenceStatus(userRef)];
  return (
    <>
      <button
        type="button"
        {...contextMenu.targetProps}
        aria-haspopup="dialog"
        onClick={(event) => {
          openCard({ userRef }, event.currentTarget);
        }}
        // Replaces the label of the presence badge inside, so it has the status
        aria-label={`View the profile of ${name} (${status.label})`}
        className="block cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {children}
      </button>
      <UserActionsMenu
        contextMenu={contextMenu}
        contextOnly
        userRef={userRef}
        // Its DM is already open
        canMessage={false}
      />
    </>
  );
}
