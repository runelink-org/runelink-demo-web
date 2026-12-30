import { newestResource } from "./resource-version";
import { channelsAtom } from "./channel-state";
import { serverRefOf, resourceKey } from "@runelink/sdk";
import type {
  NewServer,
  ResourceKey,
  Server,
  ServerChannel,
  ServerId,
  ServerRef,
  ServerWithChannels,
} from "@runelink/sdk";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import { fetchUntilCurrent } from "@/lib/fetch-until-current";
import { request, SessionChangedError } from "@/lib/runelink-session";
import type { RequestFailure, RunelinkSession } from "@/lib/runelink-session";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";
import type { TargetHost } from "@/lib/runelink-store-utils";

type ServersState = {
  serverByKey: Record<ResourceKey<ServerId>, Server>;
  serverWithChannelsByKey: Record<ResourceKey<ServerId>, ServerWithChannels>;
};

const initialState: ServersState = {
  serverByKey: {},
  serverWithChannelsByKey: {},
};

export const serversAtom = stateAtom(initialState);

// Counts the servers and channels that changed, so that a server whose reply
// may predate a change is fetched again
let changes = 0;

export function noteServerChanged(): void {
  changes += 1;
}

export function newestChannel(
  channel: ServerChannel,
  byKey = getState(channelsAtom).channelByKey,
  servers = getState(serversAtom).serverWithChannelsByKey
): ServerChannel {
  return newestResource(
    newestResource(channel, byKey[resourceKey(channel)]),
    servers[resourceKey(serverRefOf(channel))]?.channels.find(
      (cached) => cached.id === channel.id
    )
  );
}

export function newestChannels(
  channels: readonly ServerChannel[]
): readonly ServerChannel[] {
  const byKey = getState(channelsAtom).channelByKey;
  const servers = getState(serversAtom).serverWithChannelsByKey;
  return channels.map((channel) => newestChannel(channel, byKey, servers));
}

type ServerWithChannelsLoad = Deferred.Deferred<
  ServerWithChannels,
  RequestFailure
>;
let pendingServerWithChannelsLoads = new Map<
  ResourceKey<ServerId>,
  ServerWithChannelsLoad
>();

function cachedServer(
  state: ServersState,
  key: ResourceKey<ServerId>
): Server | undefined {
  return state.serverByKey[key] ?? state.serverWithChannelsByKey[key]?.server;
}

/** Lists a host's discoverable servers. */
export const fetchServers = Effect.fn("Servers.fetchAll")(function* (
  targetHost: TargetHost = null
) {
  const reply = yield* request({
    type: "servers_get_all",
    data: { target_host: targetHost },
  });

  return reply.data;
});

export const fetchServerPreview = Effect.fn("Servers.fetchPreview")(function* (
  serverRef: ServerRef,
  inviteCode: string | undefined
) {
  const reply = yield* request({
    type: "servers_get_preview",
    data: {
      server_ref: serverRef,
      ...(inviteCode !== undefined && { invite_code: inviteCode }),
    },
  });
  return reply.data;
});

const loadServerWithChannels = Effect.fn("Servers.fetchWithChannels")(
  function* (serverRef: ServerRef, beforeApplying: Effect.Effect<void>) {
    const loads = pendingServerWithChannelsLoads;
    const key = resourceKey(serverRef);
    const reply = yield* fetchUntilCurrent(
      () => changes,
      () => loads !== pendingServerWithChannelsLoads,
      request({
        type: "servers_get_with_channels",
        data: { server_ref: serverRef },
      }).pipe(Effect.tap(beforeApplying)),
      ({ data }) => {
        setState(serversAtom, (state) => {
          const server = newestResource(data.server, cachedServer(state, key));
          const channels = newestChannels(data.channels);
          return {
            serverByKey: { ...state.serverByKey, [key]: server },
            serverWithChannelsByKey: {
              ...state.serverWithChannelsByKey,
              [key]: { server, channels },
            },
          };
        });
      }
    );
    if (Option.isNone(reply)) return yield* new SessionChangedError();
    return reply.value.data;
  }
);

// Loads a server with its channels. Concurrent callers, such as the server
// load and a new membership, share one request. The reply is applied once
// `beforeApplying` finishes.
export function fetchServerWithChannels(
  serverRef: ServerRef,
  beforeApplying = Effect.void
): Effect.Effect<ServerWithChannels, RequestFailure, RunelinkSession> {
  const key = resourceKey(serverRef);
  // Uninterruptible until the shared load is running, so it is never
  // registered without starting
  return Effect.uninterruptibleMask((restore) =>
    Effect.suspend(() => {
      const pending = pendingServerWithChannelsLoads.get(key);
      if (pending) return restore(Deferred.await(pending));

      // Reset replaces this map, so an old account's load is never shared
      const loads = pendingServerWithChannelsLoads;
      const load: ServerWithChannelsLoad = Deferred.makeUnsafe();
      loads.set(key, load);
      // Detached, so a caller that stops waiting does not cancel the load for
      // the others
      return Effect.forkDetach(
        Deferred.into(
          loadServerWithChannels(serverRef, beforeApplying).pipe(
            Effect.ensuring(Effect.sync(() => loads.delete(key)))
          ),
          load
        ),
        { startImmediately: true }
      ).pipe(Effect.andThen(restore(Deferred.await(load))));
    })
  );
}

export const createServer = Effect.fn("Servers.create")(function* (
  newServer: NewServer,
  targetHost: TargetHost = null
) {
  const reply = yield* request({
    type: "servers_create",
    data: {
      new_server: newServer,
      target_host: targetHost,
    },
  });

  const key = resourceKey(reply.data);
  setState(serversAtom, (state) => ({
    serverByKey: {
      ...state.serverByKey,
      [key]: newestResource(reply.data, cachedServer(state, key)),
    },
  }));
  return reply.data;
});

/**
 * Deletes a server. Callers remove it from the stores with
 * `removeServerState` once it is deleted.
 */
export const deleteServer = Effect.fn("Servers.delete")(function* (
  serverRef: ServerRef
) {
  yield* request({
    type: "servers_delete",
    data: { server_ref: serverRef },
  });
});

bindStoreToActiveAccount(() => {
  pendingServerWithChannelsLoads = new Map();
  setState(serversAtom, initialState);
});
