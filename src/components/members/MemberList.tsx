import * as Arr from "effect/Array";
import { useAtomValue } from "@effect/atom-react";
import type { ServerRole, User } from "@runelink/sdk";
import { useMemo } from "react";
import type { ReactNode } from "react";
import {
  memberNameOrder,
  PRESENCE_STATUS_DISPLAY,
  ROLE_LABELS,
  ROLE_TEXT_CLASS_NAMES,
} from "@/components/members/member-display";
import { usePresenceStatus } from "@/components/members/use-presence-status";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { presenceAtom, selectPresenceStatus } from "@/lib/presence-store";
import { connectionAtom } from "@/lib/runelink-session";
import { cn } from "@/lib/utils";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";

// Server and DM channel members, which have the same roles
type Member = { readonly user: User; readonly role: ServerRole };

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
  const presenceStatus = usePresenceStatus(member.user);
  const status = PRESENCE_STATUS_DISPLAY[presenceStatus];
  const isOffline =
    presenceStatus === "offline" || presenceStatus === "invisible";

  return (
    <li
      {...contextMenu.targetProps}
      className="group flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-muted"
    >
      <div className="relative shrink-0">
        <div
          className={cn(
            "flex size-8 select-none items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary",
            isOffline && "opacity-50"
          )}
        >
          {member.user.name.slice(0, 2).toUpperCase()}
        </div>
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                role="img"
                aria-label={status.label}
                className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-background text-muted-foreground transition-colors group-hover:bg-muted"
              />
            }
          >
            <status.Icon className={cn("size-3", status.className)} />
          </TooltipTrigger>
          <TooltipContent>{status.label}</TooltipContent>
        </Tooltip>
      </div>
      <p
        className={cn(
          "min-w-0 flex-1 truncate text-sm font-medium",
          ROLE_TEXT_CLASS_NAMES[member.role],
          isOffline && "opacity-50"
        )}
      >
        {member.user.name}
      </p>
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
  const sections = useMemo(() => {
    const sorted = Arr.sort(members, memberNameOrder);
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
  }, [members, presence, connectedAccount]);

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
