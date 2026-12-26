import * as Arr from "effect/Array";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAtomValue } from "@effect/atom-react";
import { getState } from "@/lib/atom-registry";
import { request } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import {
  handleRunelinkUpdate,
  removeServerState,
} from "@/lib/runelink-updates";
import { resourceKey } from "@runelink/sdk";
import type {
  Server,
  ServerMember,
  ServerRef,
  ServerWithChannels,
} from "@runelink/sdk";
import { ArrowLeft, LogOut, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { useEffect, useMemo, useRef, useState } from "react";
import { confirmLeaving, leaveWithoutAsking } from "@/lib/use-app-navigation";
import { DeleteServerDialog } from "@/components/sidebar/DeleteServerDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { ServerBansSection } from "@/components/server-settings/ServerBansSection";
import { ServerInvitesSection } from "@/components/server-settings/ServerInvitesSection";
import { VisibilityPicker } from "@/components/server-settings/VisibilityPicker";
import { Switch } from "@/components/ui/switch";
import { ServerMembersTable } from "@/components/server-settings/ServerMembersTable";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { memberOrder } from "@/lib/membership-utils";
import { deleteMembership } from "@/lib/memberships-store";
import { userRefKey } from "@/lib/runelink-store-utils";
import { deleteServer } from "@/lib/servers-store";
import { usersAtom } from "@/lib/users-store";
import * as Effect from "effect/Effect";
import { requestFailureMessage } from "@/lib/request-failure";
import { formatTimestamp } from "@/lib/format-timestamp";

type ServerSettingsPageProps = {
  server: ServerWithChannels | null;
  // Why the servers couldn't be loaded
  serversError: string | null;
  members: readonly ServerMember[];
  isLoadingMembers: boolean;
  membersError: string | null;
  onDone: () => void;
};

export function ServerSettingsPage(props: ServerSettingsPageProps) {
  const account = useAtomValue(authAtom, getActiveAccount);
  return (
    <ServerSettingsContent
      key={`${account ? userRefKey(account) : "none"}:${props.server ? resourceKey(props.server.server) : "none"}`}
      {...props}
    />
  );
}

function normalizeDescription(value: string | null): string {
  return (value ?? "").replaceAll(/[^\S\r\n]+$/gmu, "").trim();
}

// Capture trace definitions once, while handlers still close over the current render.
const withLeaveServerSpan = Effect.fn("ServerSettings.leaveServer");
const withDeleteServerSpan = Effect.fn("ServerSettings.deleteServer");

function ServerSettingsContent({
  server,
  serversError,
  members,
  isLoadingMembers,
  membersError,
  onDone,
}: ServerSettingsPageProps) {
  const [baseline, setBaseline] = useState(server?.server ?? null);
  const [title, setTitle] = useState(server?.server.title ?? "");
  const [description, setDescription] = useState(
    server?.server.description ?? ""
  );
  const [visibility, setVisibility] = useState(
    server?.server.visibility ?? "private"
  );
  const [discoverable, setDiscoverable] = useState(
    server?.server.discoverable ?? false
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const mountedRef = useRef(false);
  const submittedTitle = title.trim();
  const submittedDescription = normalizeDescription(description);
  const dirty =
    baseline !== null &&
    (submittedTitle !== baseline.title.trim() ||
      submittedDescription !== normalizeDescription(baseline.description) ||
      visibility !== baseline.visibility ||
      discoverable !== baseline.discoverable);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [isLeaveDialogOpen, setIsLeaveDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const userByRefKey = useAtomValue(usersAtom, (state) => state.userByRefKey);
  const activeUser = activeAccount
    ? (userByRefKey[userRefKey(activeAccount)] ?? null)
    : null;
  const sortedMembers = useMemo(
    () => Arr.sort(members, memberOrder(userByRefKey)),
    [members, userByRefKey]
  );
  const activeServerMember = useMemo(() => {
    if (!activeAccount) {
      return null;
    }

    return (
      members.find(
        (member) =>
          member.user.name === activeAccount.name &&
          member.user.host === activeAccount.host
      ) ?? null
    );
  }, [activeAccount, members]);
  const canModerateMembers =
    activeUser?.role === "admin" || activeServerMember?.role === "admin";

  function reset() {
    if (!server) return;
    setBaseline(server.server);
    setTitle(server.server.title);
    setDescription(server.server.description ?? "");
    setVisibility(server.server.visibility);
    setDiscoverable(server.server.discoverable);
    setError(null);
    setSaved(false);
  }

  async function save(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !activeAccount ||
      !baseline ||
      !canModerateMembers ||
      isSaving ||
      !dirty ||
      !submittedTitle
    ) {
      return;
    }
    const account = activeAccount;
    setIsSaving(true);
    setError(null);
    setSaved(false);
    await runPromise(
      request({
        type: "servers_update",
        data: {
          server_ref: { host: baseline.host, id: baseline.id },
          server_update: {
            title: submittedTitle,
            description: submittedDescription || null,
            visibility,
            discoverable,
            expected_updated_at: baseline.updated_at,
          },
        },
      }).pipe(
        Effect.match({
          onSuccess: (reply) => {
            const active = authAtom.pipe(getState, getActiveAccount);
            if (
              active?.name !== account.name ||
              active?.host !== account.host
            ) {
              return;
            }
            handleRunelinkUpdate({ type: "server_upserted", data: reply.data });
            if (!mountedRef.current) return;
            setBaseline(reply.data);
            setTitle(reply.data.title);
            setDescription(reply.data.description ?? "");
            setVisibility(reply.data.visibility);
            setDiscoverable(reply.data.discoverable);
            setSaved(true);
          },
          onFailure: (failure) => {
            if (mountedRef.current) setError(requestFailureMessage(failure));
          },
        })
      )
    ).finally(() => {
      if (mountedRef.current) setIsSaving(false);
    });
  }

  // Unless the user left the page meanwhile, or it closed as the server's
  // update came first. Its changes can't be saved now.
  function leaveIfOpen() {
    if (mountedRef.current) leaveWithoutAsking(onDone);
  }

  const handleLeaveServer = withLeaveServerSpan(function* (leftServer: Server) {
    if (!activeAccount) return;
    yield* deleteMembership(leftServer, activeAccount);
    toast.success(`Left server: ${leftServer.title}`);
  });

  const handleDeleteServer = withDeleteServerSpan(function* (
    serverRef: ServerRef
  ) {
    yield* deleteServer(serverRef);
    // Now, since the update may come later
    removeServerState(serverRef);
  });

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-ml-2 size-9 shrink-0 rounded-full"
            onClick={() => {
              confirmLeaving(onDone);
            }}
            disabled={isSaving}
            aria-label="Back from server settings"
          >
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="min-w-0 truncate text-xl font-semibold text-foreground">
            <span className="text-muted-foreground font-medium">
              Server Settings
            </span>
            <span className="text-muted-foreground px-2">/</span>
            <span>{server?.server.title ?? "Unknown Server"}</span>
          </h1>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-5 sm:px-6">
        {server ? (
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
            <section>
              <h2 className="text-base font-semibold text-foreground">
                Overview
              </h2>
              <form
                className="mt-5 space-y-6"
                onSubmit={(event) => {
                  void save(event);
                }}
              >
                <div className="space-y-2">
                  <Label htmlFor="server-title">Server Title</Label>
                  <Input
                    id="server-title"
                    value={title}
                    onChange={(event) => {
                      setTitle(event.target.value);
                      setSaved(false);
                    }}
                    disabled={!canModerateMembers || isSaving}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="server-description">Server Description</Label>
                  <Textarea
                    id="server-description"
                    value={description}
                    onChange={(event) => {
                      setDescription(event.target.value);
                      setSaved(false);
                    }}
                    rows={6}
                    className="min-h-40 resize-y field-sizing-fixed"
                    disabled={!canModerateMembers || isSaving}
                  />
                </div>
                <VisibilityPicker
                  value={visibility}
                  onChange={(next) => {
                    setVisibility(next);
                    // As its host does when only the visibility changes
                    setDiscoverable(
                      next === baseline?.visibility
                        ? baseline.discoverable
                        : next === "public"
                    );
                    setSaved(false);
                  }}
                  disabled={!canModerateMembers || isSaving}
                />
                <Label className="w-fit">
                  <Switch
                    checked={discoverable}
                    onCheckedChange={(next) => {
                      setDiscoverable(next);
                      setSaved(false);
                    }}
                    disabled={!canModerateMembers || isSaving}
                  />
                  Listed on {server.server.host}
                </Label>
                {canModerateMembers ? null : (
                  <p className="text-sm text-muted-foreground">
                    Only server admins can edit server settings.
                  </p>
                )}
                {error != null && error !== "" ? (
                  <p role="alert" className="text-sm text-destructive">
                    {error} Your changes have been kept. Reset to load the
                    latest values.
                  </p>
                ) : null}
                <div className="flex items-center gap-3">
                  <Button
                    type="submit"
                    disabled={
                      !canModerateMembers ||
                      isSaving ||
                      !dirty ||
                      !submittedTitle
                    }
                  >
                    {isSaving ? "Saving..." : "Save Changes"}
                  </Button>
                  {dirty || (error != null && error !== "") ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isSaving}
                      onClick={reset}
                    >
                      Reset
                    </Button>
                  ) : null}
                  {saved ? (
                    <p role="status" className="text-sm text-muted-foreground">
                      Changes saved.
                    </p>
                  ) : null}
                </div>
              </form>
            </section>

            <section>
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  Details
                </h2>
              </div>

              <div className="mt-5 overflow-hidden rounded-2xl border border-border/60 bg-background/35">
                <div className="grid gap-0 divide-y divide-border/60">
                  <div className="grid gap-2 px-4 py-4 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-6 sm:px-5">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        Host
                      </p>
                    </div>
                    <div className="min-w-0 text-sm text-foreground">
                      {server.server.host}
                    </div>
                  </div>

                  <div className="grid gap-2 px-4 py-4 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-6 sm:px-5">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        Member Count
                      </p>
                    </div>
                    <div className="min-w-0 text-sm text-foreground">
                      {sortedMembers.length}
                    </div>
                  </div>

                  <div className="grid gap-2 px-4 py-4 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-6 sm:px-5">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        Channels
                      </p>
                    </div>
                    <div className="min-w-0 text-sm text-foreground">
                      {server.channels.length}
                    </div>
                  </div>

                  <div className="grid gap-2 px-4 py-4 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-6 sm:px-5">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        Created
                      </p>
                    </div>
                    <div className="min-w-0 text-sm text-foreground">
                      {formatTimestamp(server.server.created_at)}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {canModerateMembers || server.server.visibility === "public" ? (
              <ServerInvitesSection server={server.server} />
            ) : null}

            <section>
              <div className="flex items-center gap-2">
                <Users className="size-4 text-muted-foreground" />
                <h2 className="text-base font-semibold text-foreground">
                  Members
                </h2>
              </div>

              <div className="mt-5">
                <ServerMembersTable
                  serverRef={server.server}
                  members={sortedMembers}
                  isLoadingMembers={isLoadingMembers}
                  membersError={membersError}
                  activeAccount={activeAccount}
                  canModerateMembers={canModerateMembers}
                />
              </div>
            </section>

            {canModerateMembers ? (
              <ServerBansSection serverRef={server.server} />
            ) : null}

            <section>
              <div>
                <h2 className="text-base font-semibold text-destructive">
                  Danger Zone
                </h2>
              </div>

              <div className="mt-5 overflow-hidden rounded-2xl border border-destructive/20 bg-destructive/5">
                <div className="grid gap-0 divide-y divide-destructive/15">
                  <div className="flex items-center justify-between gap-4 px-4 py-4 sm:px-5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-destructive">
                        Leave Server
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="destructive"
                      className="shrink-0"
                      disabled={isSaving}
                      onClick={() => {
                        setIsLeaveDialogOpen(true);
                      }}
                    >
                      <LogOut className="size-4" />
                      Leave Server
                    </Button>
                  </div>

                  {canModerateMembers ? (
                    <div className="flex items-center justify-between gap-4 px-4 py-4 sm:px-5">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-destructive">
                          Delete Server
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="destructive"
                        className="shrink-0"
                        disabled={isSaving}
                        onClick={() => {
                          setIsDeleteDialogOpen(true);
                        }}
                      >
                        <Trash2 className="size-4" />
                        Delete Server
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>
            </section>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center">
            <div className="max-w-md rounded-3xl border border-border/70 bg-background/80 p-6 text-center shadow-sm backdrop-blur">
              <h2 className="text-lg font-semibold">Server Unavailable</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {serversError ?? "The selected server could not be found."}
              </p>
            </div>
          </div>
        )}

        <UnsavedChangesDialog dirty={dirty} noun="server" />

        <ConfirmDialog
          open={isLeaveDialogOpen && server !== null}
          onOpenChange={(open) => {
            setIsLeaveDialogOpen(open);
          }}
          title="Leave Server?"
          description={`You will leave ${server?.server.title ?? "the selected server"} and remove it from your sidebar.`}
          confirmLabel="Leave Server"
          pendingLabel="Leaving..."
          failureTitle="Couldn't leave server"
          onConfirm={() =>
            server
              ? handleLeaveServer(server.server).pipe(
                  Effect.tap(() => Effect.sync(leaveIfOpen))
                )
              : Effect.void
          }
        />

        <DeleteServerDialog
          server={isDeleteDialogOpen && server ? server.server : null}
          onOpenChange={(open) => {
            setIsDeleteDialogOpen(open);
          }}
          onDeleteServer={(serverRef) =>
            handleDeleteServer(serverRef).pipe(
              Effect.tap(() => Effect.sync(leaveIfOpen))
            )
          }
        />
      </div>
    </section>
  );
}
