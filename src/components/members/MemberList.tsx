import * as Arr from "effect/Array";
import { useAtomValue } from "@effect/atom-react";
import type { Profile, ServerRole, User } from "@runelink/sdk";
import { useMemo } from "react";
import type { ReactNode } from "react";
import {
  ROLE_LABELS,
  ROLE_TEXT_CLASS_NAMES,
} from "@/components/members/member-display";
import { PresenceBadge, UserAvatar } from "@/components/members/UserAvatar";
import { usePresenceStatus } from "@/components/members/use-presence-status";
import { UserLabel } from "@/components/members/UserLabel";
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

type MemberListProps<M extends Member> = {
  members: readonly M[];
  isLoading: boolean;
  error: string | null;
  renderActions: (member: M, contextMenu: ContextMenu) => ReactNode;
};

const ROLE_ORDER: ServerRole[] = ["admin", "member"];

// Members without a more specific role are just listed as online
const SECTION_LABELS: Record<ServerRole, string> = {
  admin: ROLE_LABELS.admin,
  member: "Online",
};

function MemberListItem<M extends Member>({
  member,
  renderActions,
}: Pick<MemberListProps<M>, "renderActions"> & { member: M }) {
  const contextMenu = useContextActionsMenu();
  const { openCard } = useProfileActions();
  const presenceStatus = usePresenceStatus(member.user);
  const isOffline =
    presenceStatus === "offline" || presenceStatus === "invisible";

  return (
    <li
      {...contextMenu.targetProps}
      className="group flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-muted"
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
      {renderActions(member, contextMenu)}
    </li>
  );
}

/** Members grouped by role, with offline members last. */
export function MemberList<M extends Member>({
  members,
  isLoading,
  error,
  renderActions,
}: MemberListProps<M>) {
  const presence = useAtomValue(presenceAtom);
  const connectedAccount = useAtomValue(
    connectionAtom,
    (state) => state.connectedAccount
  );
  const userByRefKey = useAtomValue(usersAtom, (state) => state.userByRefKey);
  const sections = useMemo(() => {
    const sorted = Arr.sort(members, memberNameOrder(userByRefKey));
    const isOffline = (member: M) => {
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

  if ((error != null && error !== "") || isLoading || members.length === 0) {
    return (
      <p
        className={cn(
          "px-2 py-4 text-sm",
          error != null && error !== ""
            ? "text-destructive"
            : "text-muted-foreground"
        )}
      >
        {error ?? (isLoading ? "Loading members..." : "No members yet.")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {sections.map((section) => (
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
