import type { ServerMember, ServerRef } from "@runelink/sdk";
import { Badge } from "@/components/ui/badge";
import { ServerMemberActionsMenu } from "@/components/members/ServerMemberList";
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

type ServerMembersTableProps = {
  serverRef: ServerRef;
  members: readonly ServerMember[];
  isLoadingMembers: boolean;
  membersError: string | null;
  activeAccount: { name: string; host: string } | null;
  canModerateMembers: boolean;
};

function formatServerTimestamp(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function ServerMemberTableRow({
  serverRef,
  member,
  activeAccount,
  canModerateMembers,
}: Pick<
  ServerMembersTableProps,
  "serverRef" | "activeAccount" | "canModerateMembers"
> & { member: ServerMember }) {
  const contextMenu = useContextActionsMenu();
  const status = PRESENCE_STATUS_DISPLAY[usePresenceStatus(member.user)];

  const initials = member.user.name.slice(0, 2).toUpperCase();
  const isActiveAccount =
    activeAccount?.name === member.user.name &&
    activeAccount.host === member.user.host;

  return (
    <TableRow {...contextMenu.targetProps} className="group">
      <TableCell>
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-10 shrink-0 select-none items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
            {initials}
          </div>
          <div className="min-w-0">
            <p className="truncate font-medium text-foreground">
              {member.user.name}
              {isActiveAccount ? (
                <span className="text-blue-600 dark:text-blue-300"> (you)</span>
              ) : null}
            </p>
            <p className="text-muted-foreground truncate text-xs">
              @{member.user.host}
            </p>
          </div>
        </div>
      </TableCell>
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
      <TableCell>
        <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm">
          <status.Icon className={cn("size-3.5", status.className)} />
          {status.label}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
        {formatServerTimestamp(member.joined_at)}
      </TableCell>
      <TableCell className="w-0 pr-3 text-right">
        <ServerMemberActionsMenu
          contextMenu={contextMenu}
          serverRef={serverRef}
          userRef={member.user}
          role={member.role}
          canModerateMembers={canModerateMembers}
        />
      </TableCell>
    </TableRow>
  );
}

export function ServerMembersTable({
  serverRef,
  members,
  isLoadingMembers,
  membersError,
  activeAccount,
  canModerateMembers,
}: ServerMembersTableProps) {
  if (membersError != null && membersError !== "") {
    return (
      <div className="rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
        {membersError}
      </div>
    );
  }

  if (isLoadingMembers) {
    return (
      <div className="rounded-2xl border border-border/70 bg-muted/30 px-4 py-10 text-center text-sm text-muted-foreground">
        Loading members...
      </div>
    );
  }

  if (members.length === 0) {
    return (
      <div className="rounded-2xl border border-border/70 bg-muted/30 px-4 py-10 text-center text-sm text-muted-foreground">
        No members are available for this server yet.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-background/80">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Member</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Joined</TableHead>
            <TableHead className="w-0 pr-3" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((member) => (
            <ServerMemberTableRow
              key={`${member.user.name}@${member.user.host}`}
              serverRef={serverRef}
              member={member}
              activeAccount={activeAccount}
              canModerateMembers={canModerateMembers}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
