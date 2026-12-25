import { serverRefOf, resourceKey, textChannelRefOf } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import type {
  DmChannel,
  Host,
  ResourceKey,
  Server,
  ServerChannel,
  ServerChannelId,
  ServerChannelKind,
  ServerChannelMove,
  ServerId,
  ServerPreview,
  ServerRef,
  ServerVisibility,
  ServerThread,
  ServerThreadId,
  ServerWithChannels,
  TextChannelRef,
} from "@runelink/sdk";
import { Layers3, LoaderCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { ProfileSelector } from "@/components/ProfileSelector";
import { AddServerMenu } from "@/components/sidebar/AddServerMenu";
import { CreateChannelDialog } from "@/components/sidebar/CreateChannelDialog";
import type { CreateChannelRequest } from "@/components/sidebar/CreateChannelDialog";
import { ChannelSection } from "@/components/sidebar/ChannelSection";
import { DeleteChannelDialog } from "@/components/sidebar/DeleteChannelDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ServerRailSettingsMenu } from "@/components/sidebar/ServerRailSettingsMenu";
import { ServerActionsMenu } from "@/components/sidebar/ServerActionsMenu";
import { RailLink } from "@/components/sidebar/RailLink";
import { ServerRailButton } from "@/components/sidebar/ServerRailButton";
import { UnreadDmRailLinks } from "@/components/sidebar/UnreadDmRailLinks";
import { Separator } from "@/components/ui/separator";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { confirmLeaving } from "@/lib/use-app-navigation";
import { getAppRoutePath, getContentRoute } from "@/lib/app-route";
import { dmChannelsAtom } from "@/lib/dm-channels-store";
import { readPositionsAtom } from "@/lib/read-positions-store";
import { threadsAtom } from "@/lib/thread-state";
import { sameResource } from "@/lib/runelink-store-utils";
import type { RequestEffect } from "@/lib/runelink-session";
import * as Effect from "effect/Effect";

type SidebarProps = {
  servers: readonly ServerWithChannels[];
  selectedServerKey: ResourceKey<ServerId> | null;
  selectedChannelId: ServerChannelId | null;
  selectedThreadId: ServerThreadId | null;
  selectedChannelIdByServerKey: Record<
    ResourceKey<ServerId>,
    ServerChannelId | null
  >;
  isLoading: boolean;
  error: string | null;
  isSelectedServerHydrating: boolean;
  activeHost: Host | null;
  accountRailOnly?: boolean;
  isDmsSelected: boolean;
  // Shown in place of the selected server's channels while DMs are selected
  dmsPanel: ReactNode;
  dmsHref: string;
  onSelectDms: () => void;
  onSelectDm: (dmChannel: DmChannel) => void;
  onManageAccounts: () => void;
  onSelectAccount: () => void;
  onOpenAccountSettings: () => void;
  onSelectServer: (serverRef: ServerRef) => void;
  onSelectChannel: (channel: ServerChannel) => void;
  onCreateServer: (
    host: Host,
    title: string,
    description: string,
    visibility: ServerVisibility
  ) => RequestEffect<void>;
  onSearchServers: (host: Host) => RequestEffect<readonly ServerPreview[]>;
  onJoinServer: (serverRef: ServerRef) => RequestEffect<void>;
  onOpenServerSettings: (server: Server) => void;
  onLeaveServer: (serverRef: ServerRef) => RequestEffect<void>;
  canManageChannels: boolean;
  canManageServer: (server: Server) => boolean;
  onCreateChannel: (
    server: Server,
    kind: ServerChannelKind,
    title: string,
    parentChannelId: ServerChannelId | null
  ) => RequestEffect<void>;
  onDeleteChannel: (channel: ServerChannel) => RequestEffect<void>;
  onEditChannel: (channel: ServerChannel) => void;
  onMoveChannel: (
    channel: ServerChannel,
    channelMove: ServerChannelMove
  ) => RequestEffect<void>;
  onSelectThread: (thread: ServerThread) => void;
  onOpenThreadSettings: (thread: ServerThread) => void;
};

const NO_COLLAPSED_IDS: ReadonlySet<ServerChannelId> = new Set();

const CHANNEL_PANEL_WIDTH_KEY = "runelink.demo.channels-sidebar-width";
const DEFAULT_CHANNEL_PANEL_WIDTH = 280;
const MIN_CHANNEL_PANEL_WIDTH = 160;
const MAX_CHANNEL_PANEL_WIDTH = 420;

type PendingSelection = {
  serverKey: ResourceKey<ServerId>;
  channelId: ServerChannelId | null;
};

function clampChannelPanelWidth(value: number): number {
  return Math.min(
    MAX_CHANNEL_PANEL_WIDTH,
    Math.max(MIN_CHANNEL_PANEL_WIDTH, value)
  );
}

function loadStoredChannelPanelWidth(): number {
  if (typeof window === "undefined") {
    return DEFAULT_CHANNEL_PANEL_WIDTH;
  }

  const storedWidth = window.localStorage.getItem(CHANNEL_PANEL_WIDTH_KEY);
  if (storedWidth == null || storedWidth === "") {
    return DEFAULT_CHANNEL_PANEL_WIDTH;
  }

  const parsedWidth = Number(storedWidth);
  return Number.isFinite(parsedWidth)
    ? clampChannelPanelWidth(parsedWidth)
    : DEFAULT_CHANNEL_PANEL_WIDTH;
}

export function Sidebar({
  servers,
  selectedServerKey,
  selectedChannelId,
  selectedThreadId,
  selectedChannelIdByServerKey,
  isLoading,
  error,
  isSelectedServerHydrating,
  activeHost,
  accountRailOnly = false,
  isDmsSelected,
  dmsPanel,
  dmsHref,
  onSelectDms,
  onSelectDm,
  onManageAccounts,
  onSelectAccount,
  onOpenAccountSettings,
  onSelectServer,
  onSelectChannel,
  onCreateServer,
  onSearchServers,
  onJoinServer,
  onOpenServerSettings,
  onLeaveServer,
  canManageChannels,
  canManageServer,
  onCreateChannel,
  onDeleteChannel,
  onEditChannel,
  onMoveChannel,
  onSelectThread,
  onOpenThreadSettings,
}: SidebarProps) {
  const serverMenu = useContextActionsMenu();
  const addServerMenu = useContextActionsMenu();
  const [channelPanelWidth, setChannelPanelWidth] = useState<number>(() =>
    loadStoredChannelPanelWidth()
  );
  const [createChannelRequest, setCreateChannelRequest] = useState<
    (CreateChannelRequest & { server: Server }) | null
  >(null);
  const [channelPendingDelete, setChannelPendingDelete] =
    useState<ServerChannel | null>(null);
  const [serverPendingLeave, setServerPendingLeave] = useState<Server | null>(
    null
  );
  const [collapsedIdsByServerKey, setCollapsedIdsByServerKey] = useState<
    Record<ResourceKey<ServerId>, ReadonlySet<ServerChannelId>>
  >({});
  const [pendingSelection, setPendingSelection] =
    useState<PendingSelection | null>(null);
  const previousSelectionRef = useRef({
    serverKey: selectedServerKey,
    channelId: selectedChannelId,
  });
  const pendingNavigationTimeoutRef = useRef<number | null>(null);

  const isDmsShown = isDmsSelected && pendingSelection === null;
  // As one string, so only a change to which are unread renders again
  const unreadTextChannelKeys = useAtomValue(readPositionsAtom, (state) =>
    Object.values(state.summaryByTextChannelKey)
      .filter((summary) => summary.unread_count > 0)
      .map((summary) => resourceKey(summary.text_channel_ref))
      .join(" ")
  );
  const unreadKeys = useMemo(
    () => new Set(unreadTextChannelKeys.split(" ")),
    [unreadTextChannelKeys]
  );
  const isUnread = (textChannelRef: TextChannelRef) =>
    unreadKeys.has(resourceKey(textChannelRef));
  // The channels that own unread text channels, or whose threads do
  const unreadChannelKeyList = useAtomValue(readPositionsAtom, (state) =>
    Object.values(state.summaryByTextChannelKey)
      .flatMap(({ unread_count, channel_id, text_channel_ref }) =>
        unread_count > 0 && channel_id !== null
          ? [resourceKey({ host: text_channel_ref.host, id: channel_id })]
          : []
      )
      .join(" ")
  );
  const unreadChannelKeys = useMemo(
    () => new Set(unreadChannelKeyList.split(" ")),
    [unreadChannelKeyList]
  );
  const dmMemberships = useAtomValue(
    dmChannelsAtom,
    (state) => state.memberships
  );
  // The servers with unread threads. Archived ones aren't shown.
  const unreadThreadServerKeys = useAtomValue(threadsAtom, (state) =>
    Object.values(state.threadByKey)
      .filter(
        (thread) =>
          thread.archived_at === null && isUnread(textChannelRefOf(thread))
      )
      .map((thread) => resourceKey(serverRefOf(thread)))
      .join(" ")
  );
  const effectiveSelectedServerKey =
    pendingSelection?.serverKey ?? selectedServerKey;
  // A pending selection of no channel is kept, rather than showing the
  // previous server's channel
  const effectiveSelectedChannelId = pendingSelection
    ? pendingSelection.channelId
    : selectedChannelId;
  const selectedServer =
    servers.find(
      ({ server }) => resourceKey(server) === effectiveSelectedServerKey
    ) ?? null;
  // The server whose channels are shown, which may be a pending selection
  const shownServerKey = selectedServer
    ? resourceKey(selectedServer.server)
    : null;
  const createChannelServer = createChannelRequest
    ? servers.find(({ server }) =>
        sameResource(server, createChannelRequest.server)
      )
    : undefined;

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    window.localStorage.setItem(
      CHANNEL_PANEL_WIDTH_KEY,
      String(channelPanelWidth)
    );
  }, [channelPanelWidth]);

  useEffect(
    () => () => {
      if (pendingNavigationTimeoutRef.current !== null) {
        window.clearTimeout(pendingNavigationTimeoutRef.current);
      }
    },
    []
  );

  useEffect(() => {
    if (!pendingSelection) {
      previousSelectionRef.current = {
        serverKey: selectedServerKey,
        channelId: selectedChannelId,
      };
      return undefined;
    }

    const selectionChangedExternally =
      previousSelectionRef.current.serverKey !== selectedServerKey ||
      previousSelectionRef.current.channelId !== selectedChannelId;
    const pendingSelectionCommitted =
      selectedServerKey === pendingSelection.serverKey &&
      (pendingSelection.channelId === null ||
        selectedChannelId === pendingSelection.channelId);

    if (pendingSelectionCommitted || selectionChangedExternally) {
      const timeoutId = window.setTimeout(() => {
        setPendingSelection(null);
      }, 0);

      previousSelectionRef.current = {
        serverKey: selectedServerKey,
        channelId: selectedChannelId,
      };

      return () => {
        window.clearTimeout(timeoutId);
      };
    }

    previousSelectionRef.current = {
      serverKey: selectedServerKey,
      channelId: selectedChannelId,
    };
    return undefined;
  }, [pendingSelection, selectedChannelId, selectedServerKey]);

  function openCreateChannel(
    server: Server,
    kind: ServerChannelKind,
    parentChannelId: ServerChannelId | null = null
  ) {
    setCreateChannelRequest({ server, kind, parentChannelId });
  }

  function handleResizeStart(event: React.PointerEvent<HTMLButtonElement>) {
    event.preventDefault();

    const startX = event.clientX;
    const startWidth = channelPanelWidth;

    function handlePointerMove(pointerEvent: PointerEvent) {
      setChannelPanelWidth(
        clampChannelPanelWidth(startWidth + pointerEvent.clientX - startX)
      );
    }

    function handlePointerUp() {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
  }

  function scheduleSelectionCommit(
    nextSelection: PendingSelection,
    commitSelection: () => void
  ) {
    const select = () => {
      if (pendingNavigationTimeoutRef.current !== null) {
        window.clearTimeout(pendingNavigationTimeoutRef.current);
      }

      flushSync(() => {
        setPendingSelection(nextSelection);
      });

      pendingNavigationTimeoutRef.current = window.setTimeout(() => {
        pendingNavigationTimeoutRef.current = null;
        commitSelection();
      }, 0);
    };
    // Selecting what's already open doesn't leave it
    if (
      nextSelection.serverKey === selectedServerKey &&
      nextSelection.channelId === selectedChannelId
    ) {
      select();
    } else {
      confirmLeaving(select);
    }
  }

  const serverSelectionHint =
    error != null && error !== ""
      ? "RuneLink could not load your available servers."
      : "Select a server on the left to browse its channels.";

  function renderServerRail() {
    if (accountRailOnly) return null;
    if (isLoading) {
      return (
        <div className="flex size-12 items-center justify-center rounded-2xl border border-sidebar-border bg-sidebar-accent text-sidebar-foreground/70">
          <LoaderCircle className="size-4 animate-spin" />
        </div>
      );
    }
    if (servers.length === 0) {
      return (
        <div className="flex size-12 items-center justify-center rounded-2xl border border-dashed border-sidebar-border bg-sidebar-accent/60 text-sidebar-foreground/50">
          <Layers3 className="size-4" />
        </div>
      );
    }
    return servers.map(({ server, channels }) => {
      const serverKey = resourceKey(server);
      const isSelected = serverKey === effectiveSelectedServerKey;
      const hasUnread =
        channels.some((channel) => {
          // With the posts the user is in, which it rolls up
          if (channel.kind === "forum") {
            return unreadChannelKeys.has(resourceKey(channel));
          }
          return channel.kind === "text" && isUnread(textChannelRefOf(channel));
        }) || unreadThreadServerKeys.split(" ").includes(serverKey);

      return (
        <ServerRailButton
          key={serverKey}
          isSelected={isSelected}
          isUnread={hasUnread}
          server={server}
          href={getAppRoutePath(
            getContentRoute(
              server,
              selectedChannelIdByServerKey[serverKey] ?? null
            )
          )}
          onOpenServerSettings={onOpenServerSettings}
          canCreateChannels={canManageServer(server)}
          onCreateChannel={openCreateChannel}
          onLeaveServer={setServerPendingLeave}
          onSelect={() => {
            scheduleSelectionCommit(
              {
                serverKey,
                channelId: selectedChannelIdByServerKey[serverKey] ?? null,
              },
              () => {
                onSelectServer(server);
              }
            );
          }}
        />
      );
    });
  }

  return (
    <aside
      className={[
        "relative z-20 flex shrink-0 border-r border-sidebar-border bg-sidebar/95 backdrop-blur",
        accountRailOnly ? "w-20" : "w-full sm:w-auto",
      ].join(" ")}
    >
      <div
        {...(accountRailOnly ? {} : addServerMenu.targetProps)}
        className="flex w-20 flex-col items-center gap-4 border-r border-sidebar-border/80 py-4"
      >
        {accountRailOnly ? (
          <div className="flex flex-col items-center gap-2 text-center">
            <img
              src="/logos/runelink_logo_black.svg"
              alt="RuneLink"
              className="size-12 drop-shadow-sm dark:hidden"
            />
            <img
              src="/logos/runelink_logo_white.svg"
              alt="RuneLink"
              className="hidden size-12 drop-shadow-sm dark:block"
            />
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4">
            <RailLink
              label="Direct Messages"
              href={dmsHref}
              isSelected={isDmsShown}
              isUnread={(dmMemberships ?? []).some(({ dm_channel }) =>
                isUnread(textChannelRefOf(dm_channel))
              )}
              onSelect={onSelectDms}
            >
              <span
                aria-hidden
                className="size-8 bg-current [mask:url(/logos/runelink_logo_black.svg)_center/contain_no-repeat]"
              />
            </RailLink>
            <UnreadDmRailLinks onSelectDm={onSelectDm} />
            <Separator className="w-8 bg-sidebar-border" />
          </div>
        )}

        <div
          className="flex min-h-0 w-full flex-1 flex-col items-center gap-3 overflow-y-auto px-3 pb-1"
          data-sidebar-scroll
        >
          {renderServerRail()}

          {accountRailOnly ? null : (
            <AddServerMenu
              contextMenu={addServerMenu}
              activeHost={activeHost}
              joinedServers={servers.map(({ server }) => server)}
              onSelectServer={onSelectServer}
              onCreateServer={onCreateServer}
              onSearchServers={onSearchServers}
              onJoinServer={onJoinServer}
            />
          )}
        </div>

        {accountRailOnly ? null : <ServerRailSettingsMenu />}

        <ProfileSelector
          isAuthScreenOpen={accountRailOnly}
          onManageAccounts={onManageAccounts}
          onSelectAccount={onSelectAccount}
          onOpenAccountSettings={onOpenAccountSettings}
        />
      </div>

      {accountRailOnly ? null : (
        <div
          className="flex min-w-0 flex-1 flex-col bg-sidebar sm:flex-none"
          style={{ width: `${channelPanelWidth}px` }}
        >
          {isDmsShown ? (
            dmsPanel
          ) : (
            <>
              <div className="border-b border-sidebar-border/80 px-4 py-4">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <h2
                    {...(selectedServer ? serverMenu.targetProps : {})}
                    className="min-w-0 flex-1 truncate text-lg font-semibold text-sidebar-foreground"
                  >
                    {selectedServer ? (
                      <button
                        type="button"
                        className="block w-full cursor-pointer truncate rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        onClick={() => {
                          onOpenServerSettings(selectedServer.server);
                        }}
                      >
                        {selectedServer.server.title}
                      </button>
                    ) : (
                      "Choose a server"
                    )}
                  </h2>
                  {selectedServer ? (
                    <ServerActionsMenu
                      contextMenu={serverMenu}
                      server={selectedServer.server}
                      onOpenServerSettings={onOpenServerSettings}
                      canCreateChannels={canManageServer(selectedServer.server)}
                      onCreateChannel={openCreateChannel}
                      onLeaveServer={(server) => {
                        setServerPendingLeave(server);
                      }}
                    />
                  ) : null}
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-sidebar-foreground/70">
                  {selectedServer
                    ? (selectedServer.server.description ?? "")
                    : serverSelectionHint}
                </p>
              </div>

              <ChannelSection
                // Channel IDs are only unique on their host, so tree interaction
                // state starts over for each server
                key={shownServerKey ?? "none"}
                selectedServer={selectedServer}
                selectedChannelId={effectiveSelectedChannelId}
                selectedThreadId={pendingSelection ? null : selectedThreadId}
                onSelectThread={onSelectThread}
                onOpenThreadSettings={onOpenThreadSettings}
                collapsedIds={
                  (shownServerKey === null
                    ? undefined
                    : collapsedIdsByServerKey[shownServerKey]) ??
                  NO_COLLAPSED_IDS
                }
                onCollapsedIdsChange={(update) => {
                  if (shownServerKey === null) return;
                  const key = shownServerKey;
                  setCollapsedIdsByServerKey((current) => {
                    const previous = current[key] ?? NO_COLLAPSED_IDS;
                    const next = update(previous);
                    return next === previous
                      ? current
                      : { ...current, [key]: next };
                  });
                }}
                isLoading={isLoading}
                error={error}
                isSelectedServerHydrating={isSelectedServerHydrating}
                canManageChannels={canManageChannels}
                onOpenCreateChannel={(kind, parentChannelId) => {
                  if (selectedServer) {
                    openCreateChannel(
                      selectedServer.server,
                      kind,
                      parentChannelId
                    );
                  }
                }}
                onSelectChannel={(channel) => {
                  scheduleSelectionCommit(
                    {
                      serverKey: resourceKey(serverRefOf(channel)),
                      channelId: channel.id,
                    },
                    () => {
                      onSelectChannel(channel);
                    }
                  );
                }}
                onDeleteChannel={(channel) => {
                  setChannelPendingDelete(channel);
                }}
                onMoveChannel={onMoveChannel}
                onEditChannel={onEditChannel}
              />
            </>
          )}
        </div>
      )}

      {accountRailOnly ? null : (
        <button
          type="button"
          className="group relative hidden w-3 shrink-0 cursor-col-resize items-stretch justify-center bg-sidebar/40 transition hover:bg-sidebar-accent/60 sm:flex"
          aria-label="Resize channels sidebar"
          onPointerDown={handleResizeStart}
        >
          <Separator
            orientation="vertical"
            className="bg-sidebar-border transition group-hover:bg-primary"
          />
        </button>
      )}

      <CreateChannelDialog
        request={createChannelRequest}
        channels={createChannelServer?.channels ?? []}
        onOpenChange={(open) => {
          if (!open) {
            setCreateChannelRequest(null);
          }
        }}
        onCreateChannel={(kind, title, parentChannelId) => {
          // The dialog only opens for a request
          if (!createChannelRequest) return Effect.void;
          return onCreateChannel(
            createChannelRequest.server,
            kind,
            title,
            parentChannelId
          );
        }}
      />

      <DeleteChannelDialog
        channel={channelPendingDelete}
        onOpenChange={(open) => {
          if (!open) {
            setChannelPendingDelete(null);
          }
        }}
        onDeleteChannel={onDeleteChannel}
      />

      <ConfirmDialog
        open={serverPendingLeave !== null}
        onOpenChange={(open) => {
          if (!open) {
            setServerPendingLeave(null);
          }
        }}
        title="Leave Server?"
        description={`You will leave ${serverPendingLeave?.title ?? "the selected server"} and remove it from your sidebar.`}
        confirmLabel="Leave Server"
        pendingLabel="Leaving..."
        failureTitle="Couldn't leave server"
        onConfirm={() =>
          serverPendingLeave
            ? onLeaveServer(serverPendingLeave).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    toast.success(`Left server: ${serverPendingLeave.title}`);
                  })
                )
              )
            : Effect.void
        }
      />
    </aside>
  );
}
