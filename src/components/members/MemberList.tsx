import * as Arr from "effect/Array";
import { useAtomValue } from "@effect/atom-react";
import type { Profile, ServerRole, User } from "@runelink/sdk";
import { memo, useDeferredValue, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  ROLE_LABELS,
  ROLE_TEXT_CLASS_NAMES,
} from "@/components/members/member-display";
import { PresenceBadge, UserAvatar } from "@/components/members/UserAvatar";
import { usePresenceStatus } from "@/components/members/use-presence-status";
import { UserLabel } from "@/components/members/UserLabel";
import { UserMenuButton } from "@/components/members/UserActionsMenu";
import { memberNameOrder } from "@/lib/membership-utils";
import { presenceAtom, selectPresenceStatus } from "@/lib/presence-store";
import { connectionAtom } from "@/lib/runelink-session";
import { usersAtom } from "@/lib/users-store";
import { cn } from "@/lib/utils";
import { useProfileActions } from "@/lib/profile-actions-context";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";

// Server and DM channel members, which have the same roles
type Member = {
  readonly user: User;
  readonly profile?: Profile | null;
  readonly role: ServerRole;
};

type ContextMenu = ReturnType<typeof useContextActionsMenu>;

type MemberListProps = {
  members: readonly Member[];
  isLoading: boolean;
  error: string | null;
  // The member's menu and its button, which `autoFocus` focuses once mounted
  renderActions: (
    member: Member,
    contextMenu: ContextMenu,
    autoFocus: boolean
  ) => ReactNode;
};

// Up to this many members show at once rather than in the background
const MAX_MEMBERS_AT_ONCE = 500;

const ROLE_ORDER: ServerRole[] = ["admin", "member"];

// Members without a more specific role are just listed as online
const SECTION_LABELS: Record<ServerRole, string> = {
  admin: ROLE_LABELS.admin,
  member: "Online",
};

// Memoized, since the list renders whenever anyone's status changes
const MemberListItem = memo(MemberListItemContent);

function MemberListItemContent({
  member,
  renderActions,
}: Pick<MemberListProps, "renderActions"> & { member: Member }) {
  const contextMenu = useContextActionsMenu();
  const { openCard } = useProfileActions();
  // The menu mounts once it may be used, in place of a button that looks the
  // same, since one for each member is slow to render
  const [menuUse, setMenuUse] = useState<"hover" | "focus" | null>(null);
  const presenceStatus = usePresenceStatus(member.user);
  const isOffline =
    presenceStatus === "offline" || presenceStatus === "invisible";

  return (
    <li
      {...contextMenu.targetProps}
      // The browser skips the layout of rows off screen. Their content is
      // 2.25rem high, without the padding.
      className="group flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors [contain-intrinsic-size:auto_2.25rem] [content-visibility:auto] hover:bg-muted"
    >
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={(event) => {
          openCard({ userRef: member.user }, event.currentTarget);
        }}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="relative shrink-0">
          <UserAvatar
            userRef={member.user}
            className={cn(isOffline && "opacity-50")}
          />
          <PresenceBadge
            userRef={member.user}
            className="bg-background group-hover:bg-muted"
          />
        </span>
        <UserLabel
          userRef={member.user}
          className={cn(
            ROLE_TEXT_CLASS_NAMES[member.role],
            isOffline && "opacity-50"
          )}
        />
      </button>
      {menuUse !== null || contextMenu.hasOpenedMenu ? (
        renderActions(member, contextMenu, menuUse === "focus")
      ) : (
        <UserMenuButton
          userRef={member.user}
          aria-haspopup="menu"
          aria-expanded={false}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") setMenuUse("hover");
          }}
          onFocus={(event) => {
            // Not from a press, whose click would miss the button's replacement
            if (event.currentTarget.matches(":focus-visible")) {
              setMenuUse("focus");
            }
          }}
          onClick={() => {
            setMenuUse("focus");
            contextMenu.openMenuAtTrigger();
          }}
        />
      )}
    </li>
  );
}

/** Members grouped by role, with offline members last. */
export function MemberList({
  members,
  isLoading,
  error,
  renderActions,
}: MemberListProps) {
  const presence = useAtomValue(presenceAtom);
  const connectedAccount = useAtomValue(
    connectionAtom,
    (state) => state.connectedAccount
  );
  const userByRefKey = useAtomValue(usersAtom, (state) => state.userByRefKey);
  const sections = useMemo(() => {
    const sorted = Arr.sort(members, memberNameOrder(userByRefKey));
    const isOffline = (member: Member) => {
      const status = selectPresenceStatus(
        presence,
        member.user,
        connectedAccount
      );
      return status === "offline" || status === "invisible";
    };
    return [
      ...ROLE_ORDER.map((role) => ({
        key: role,
        label: SECTION_LABELS[role],
        members: sorted.filter(
          (member) => member.role === role && !isOffline(member)
        ),
      })),
      { key: "offline", label: "Offline", members: sorted.filter(isOffline) },
    ].filter((section) => section.members.length > 0);
  }, [members, presence, connectedAccount, userByRefKey]);

  // Listed in the background, since a server's thousands of members would
  // otherwise keep its messages from showing
  const shownSections = useDeferredValue(
    sections,
    members.length > MAX_MEMBERS_AT_ONCE ? [] : undefined
  );
  const isListing =
    isLoading || (members.length > 0 && shownSections.length === 0);

  if ((error != null && error !== "") || isListing || members.length === 0) {
    return (
      <p
        className={cn(
          "px-2 py-4 text-sm",
          error != null && error !== ""
            ? "text-destructive"
            : "text-muted-foreground"
        )}
      >
        {error ?? (isListing ? "Loading members..." : "No members yet.")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {shownSections.map((section) => (
        <section key={section.key}>
          <h2 className="px-2 pb-1 text-xs font-semibold text-muted-foreground">
            {section.label} — {section.members.length}
          </h2>
          <ul>
            {section.members.map((member) => (
              <MemberListItem
                key={`${member.user.name}@${member.user.host}`}
                member={member}
                renderActions={renderActions}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
