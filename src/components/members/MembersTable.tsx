import * as Arr from "effect/Array";
import { useAtomValue } from "@effect/atom-react";
import type { DmChannelMember, ServerMember } from "@runelink/sdk";
import { useMemo } from "react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { UserAvatar } from "@/components/members/UserAvatar";
import { UserLabel } from "@/components/members/UserLabel";
import { sameUserRef } from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { useProfileActions } from "@/lib/profile-actions-context";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import {
  PRESENCE_STATUS_DISPLAY,
  ROLE_LABELS,
  ROLE_TEXT_CLASS_NAMES,
} from "@/components/members/member-display";
import { usePresenceStatus } from "@/components/members/use-presence-status";
import { cn } from "@/lib/utils";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatTimestamp } from "@/lib/format-timestamp";
import { hourCycleAtom } from "@/lib/hour-cycle";
import { memberOrder } from "@/lib/membership-utils";
import { usersAtom } from "@/lib/users-store";

// Server and DM channel members, which have the same roles
type Member = ServerMember | DmChannelMember;

type MembersTableProps = {
  members: readonly Member[];
  isLoading: boolean;
  error: string | null;
  showsRoles?: boolean;
  renderActions: (
    member: Member,
    contextMenu: ReturnType<typeof useContextActionsMenu>
  ) => ReactNode;
};

function MemberTableRow({
  member,
  showsRoles,
  renderActions,
}: Pick<MembersTableProps, "showsRoles" | "renderActions"> & {
  member: Member;
}) {
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const hourCycle = useAtomValue(hourCycleAtom);
  const contextMenu = useContextActionsMenu();
  const { openCard } = useProfileActions();
  const status = PRESENCE_STATUS_DISPLAY[usePresenceStatus(member.user)];

  const isActiveAccount = sameUserRef(activeAccount, member.user);

  return (
    <TableRow {...contextMenu.targetProps} className="group">
      <TableCell>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={(event) => {
            openCard({ userRef: member.user }, event.currentTarget);
          }}
          className="flex min-w-0 cursor-pointer items-center gap-3 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <UserAvatar userRef={member.user} className="size-10" />
          <UserLabel userRef={member.user}>
            {isActiveAccount ? (
              <span className="text-blue-600 dark:text-blue-300"> (you)</span>
            ) : null}
          </UserLabel>
        </button>
      </TableCell>
      {showsRoles ? (
        <TableCell>
          <Badge
            variant="secondary"
            className={
              member.role === "admin"
                ? `rounded-full border border-violet-200 bg-violet-100 dark:border-violet-400/30 dark:bg-violet-400/15 ${ROLE_TEXT_CLASS_NAMES.admin}`
                : "rounded-full"
            }
          >
            {ROLE_LABELS[member.role]}
          </Badge>
        </TableCell>
      ) : null}
      <TableCell>
        <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm">
          <status.Icon className={cn("size-3.5", status.className)} />
          {status.label}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
        {formatTimestamp(member.joined_at, hourCycle)}
      </TableCell>
      <TableCell className="w-0 pr-3 text-right">
        {renderActions(member, contextMenu)}
      </TableCell>
    </TableRow>
  );
}

/** Members with admins first, their presence statuses, and their menus. */
export function MembersTable({
  members,
  isLoading,
  error,
  showsRoles = true,
  renderActions,
}: MembersTableProps) {
  const userByRefKey = useAtomValue(usersAtom, (state) => state.userByRefKey);
  const sortedMembers = useMemo(
    () => Arr.sort(members, memberOrder(userByRefKey)),
    [members, userByRefKey]
  );
  if (error != null && error !== "") {
    return (
      <div className="rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
        {error}
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-border/70 bg-muted/30 px-4 py-10 text-center text-sm text-muted-foreground">
        Loading members...
      </div>
    );
  }

  if (members.length === 0) {
    return (
      <div className="rounded-2xl border border-border/70 bg-muted/30 px-4 py-10 text-center text-sm text-muted-foreground">
        No members yet.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-background/80">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Member</TableHead>
            {showsRoles ? <TableHead>Role</TableHead> : null}
            <TableHead>Status</TableHead>
            <TableHead>Joined</TableHead>
            <TableHead className="w-0 pr-3" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedMembers.map((member) => (
            <MemberTableRow
              key={`${member.user.name}@${member.user.host}`}
              member={member}
              showsRoles={showsRoles}
              renderActions={renderActions}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
