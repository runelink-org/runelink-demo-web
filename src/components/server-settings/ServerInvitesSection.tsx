import { resourceKey } from "@runelink/sdk";
import type { Server, ServerInvite } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { CalendarClock, Copy, Link, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { InviteDialog } from "@/components/server-settings/InviteDialog";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { inviteLink } from "@/lib/app-route";
import { copyToClipboard } from "@/lib/clipboard";
import { formatTimestamp } from "@/lib/format-timestamp";
import { hourCycleAtom } from "@/lib/hour-cycle";
import { userRefKey } from "@/lib/runelink-store-utils";
import {
  isExpiredInvite,
  loadInvites,
  revokeInvite,
  serverAccessAtom,
} from "@/lib/server-access-store";

function audienceLabel(invite: ServerInvite): string {
  if (invite.user_ref !== null) return userRefKey(invite.user_ref);
  if (invite.max_uses === null) return "Anyone";
  return invite.max_uses === 1 ? "One person" : `${invite.max_uses} people`;
}

/** How many people joined with an invite, which opens who they are. */
function InviteUses({ uses }: { uses: ServerInvite["uses"] }) {
  if (uses.length === 0) return 0;
  return (
    <Popover>
      <PopoverTrigger
        render={<Button type="button" variant="outline" size="sm" />}
      >
        {uses.length}
      </PopoverTrigger>
      <PopoverContent
        aria-label="Joined"
        align="start"
        className="max-h-64 w-auto max-w-80 overflow-y-auto p-3 text-sm"
      >
        <ul className="space-y-1">
          {uses.map((use) => (
            <li
              key={`${userRefKey(use.user_ref)} ${use.used_at}`}
              className="break-all"
            >
              {userRefKey(use.user_ref)}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function PublicLink({ server }: { server: Server }) {
  const link = inviteLink(server);
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border/70 bg-background/80 px-4 py-3">
      <p className="min-w-0 flex-1 truncate text-sm">{link}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          void copyToClipboard(link, "Copied invite link.");
        }}
      >
        <Copy className="size-4" />
        Copy Link
      </Button>
    </div>
  );
}

function PrivateInvites({ server }: { server: Server }) {
  const error = useLoadWhileConnected(() => loadInvites(server));
  const loaded = useAtomValue(
    serverAccessAtom,
    (state) => state.invitesByServerKey[resourceKey(server)]
  );
  const hourCycle = useAtomValue(hourCycleAtom);
  const [view, setView] = useState<"active" | "expired">("active");
  const isExpiredView = view === "expired";
  const shown = loaded?.invites.filter(
    (invite) => isExpiredInvite(invite, loaded.asOf) === isExpiredView
  );
  // The invite whose expiry is changing, or "new" for creating one
  const [editing, setEditing] = useState<ServerInvite | "new" | null>(null);
  const [revoking, setRevoking] = useState<ServerInvite | null>(null);

  function renderInvites() {
    if (shown === undefined || shown.length === 0) {
      const emptyMessage =
        shown === undefined ? "Loading invites..." : `No ${view} invites.`;
      return (
        <div className="rounded-2xl border border-border/70 bg-muted/30 px-4 py-6 text-center text-sm text-muted-foreground">
          {error ?? emptyMessage}
        </div>
      );
    }
    return (
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-background/80">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>For</TableHead>
              <TableHead>Joined</TableHead>
              <TableHead>{isExpiredView ? "Expired" : "Expires"}</TableHead>
              <TableHead>Created By</TableHead>
              <TableHead className="w-0 pr-3" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((invite) => (
              <TableRow key={invite.code}>
                <TableCell>{audienceLabel(invite)}</TableCell>
                <TableCell>
                  <InviteUses uses={invite.uses} />
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {invite.expires_at === null
                    ? "Never"
                    : formatTimestamp(invite.expires_at, hourCycle)}
                </TableCell>
                <TableCell>{userRefKey(invite.creator)}</TableCell>
                <TableCell className="w-0 pr-3">
                  <div className="flex justify-end gap-1">
                    {isExpiredView ? null : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Copy invite link"
                        title="Copy Link"
                        onClick={() => {
                          void copyToClipboard(
                            inviteLink(server, invite.code),
                            "Copied invite link."
                          );
                        }}
                      >
                        <Link className="size-4" />
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Change expiration"
                      title="Change Expiration"
                      onClick={() => {
                        setEditing(invite);
                      }}
                    >
                      <CalendarClock className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="text-destructive"
                      aria-label="Revoke invite"
                      title="Revoke"
                      onClick={() => {
                        setRevoking(invite);
                      }}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ToggleGroup
        aria-label="Invites to show"
        value={[view]}
        onValueChange={([next]) => {
          if (next === "active" || next === "expired") setView(next);
        }}
      >
        <ToggleGroupItem value="active">Active</ToggleGroupItem>
        <ToggleGroupItem value="expired">Expired</ToggleGroupItem>
      </ToggleGroup>
      {renderInvites()}
      {error !== null && shown !== undefined && shown.length > 0 ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        // A new invite would be missing from a list that didn't load
        disabled={loaded === undefined}
        onClick={() => {
          setView("active");
          setEditing("new");
        }}
      >
        <Plus className="size-4" />
        Create Invite
      </Button>

      {editing === null ? null : (
        <InviteDialog
          serverRef={server}
          invite={editing === "new" ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {revoking === null ? null : (
        <ConfirmDialog
          open
          onOpenChange={() => {
            setRevoking(null);
          }}
          title="Revoke Invite?"
          description="Its link will stop working for good. People who joined with it stay."
          confirmLabel="Revoke"
          pendingLabel="Revoking..."
          failureTitle="Couldn't revoke invite"
          onConfirm={() => revokeInvite(server, revoking.code)}
        />
      )}
    </div>
  );
}

/** How people get into a server: its link if it's public, or its invites. */
export function ServerInvitesSection({ server }: { server: Server }) {
  return (
    <section>
      <h2 className="text-base font-semibold text-foreground">
        {server.visibility === "public" ? "Invite Link" : "Invites"}
      </h2>
      <div className="mt-5">
        {server.visibility === "public" ? (
          <PublicLink server={server} />
        ) : (
          <PrivateInvites server={server} />
        )}
      </div>
    </section>
  );
}
