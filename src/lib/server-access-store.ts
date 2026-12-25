import { resourceKey } from "@runelink/sdk";
import type {
  NewServerInvite,
  ResourceKey,
  ServerBan,
  ServerBanTarget,
  ServerId,
  ServerInvite,
  ServerInviteUpdate,
  ServerRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { setState, stateAtom } from "@/lib/atom-registry";
import { request } from "@/lib/runelink-session";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

type LoadedInvites = {
  invites: readonly ServerInvite[];
  // When they last changed here, to tell which have expired
  asOf: number;
};

// What admins see of who can join their servers. Hosts send no updates for
// these, so they are loaded each time they are shown.
type ServerAccessState = {
  invitesByServerKey: Record<ResourceKey<ServerId>, LoadedInvites>;
  bansByServerKey: Record<ResourceKey<ServerId>, readonly ServerBan[]>;
};

const initialState: ServerAccessState = {
  invitesByServerKey: {},
  bansByServerKey: {},
};

export const serverAccessAtom = stateAtom(initialState);

export function isExpiredInvite(invite: ServerInvite, asOf: number): boolean {
  return invite.expires_at !== null && Date.parse(invite.expires_at) <= asOf;
}

export function sameBanTarget(a: ServerBanTarget, b: ServerBanTarget): boolean {
  return a.host === b.host && a.user_name === b.user_name;
}

// Changes to these lists only apply to loaded ones, since a list must not show
// just the invite or ban that changed

function changeInvites(
  serverRef: ServerRef,
  change: (invites: readonly ServerInvite[]) => readonly ServerInvite[]
): void {
  const key = resourceKey(serverRef);
  setState(serverAccessAtom, ({ invitesByServerKey }) => {
    const loaded = invitesByServerKey[key];
    if (loaded === undefined) return {};
    const invites = change(loaded.invites);
    return {
      invitesByServerKey: {
        ...invitesByServerKey,
        [key]: { invites, asOf: Date.now() },
      },
    };
  });
}

function changeBans(
  serverRef: ServerRef,
  change: (bans: readonly ServerBan[]) => readonly ServerBan[]
): void {
  const key = resourceKey(serverRef);
  setState(serverAccessAtom, ({ bansByServerKey }) => {
    const bans = bansByServerKey[key];
    return bans === undefined
      ? {}
      : { bansByServerKey: { ...bansByServerKey, [key]: change(bans) } };
  });
}

export const loadInvites = Effect.fn("ServerAccess.loadInvites")(function* (
  serverRef: ServerRef
) {
  const { data } = yield* request({
    type: "invites_get_by_server",
    data: { server_ref: serverRef },
  });
  setState(serverAccessAtom, ({ invitesByServerKey }) => ({
    invitesByServerKey: {
      ...invitesByServerKey,
      [resourceKey(serverRef)]: { invites: data, asOf: Date.now() },
    },
  }));
});

export const createInvite = Effect.fn("ServerAccess.createInvite")(function* (
  serverRef: ServerRef,
  newInvite: NewServerInvite
) {
  const { data } = yield* request({
    type: "invites_create",
    data: { server_ref: serverRef, new_invite: newInvite },
  });
  changeInvites(serverRef, (invites) => [data, ...invites]);
});

export const updateInvite = Effect.fn("ServerAccess.updateInvite")(function* (
  serverRef: ServerRef,
  inviteCode: string,
  inviteUpdate: ServerInviteUpdate
) {
  const { data } = yield* request({
    type: "invites_update",
    data: {
      server_ref: serverRef,
      invite_code: inviteCode,
      invite_update: inviteUpdate,
    },
  });
  changeInvites(serverRef, (invites) =>
    invites.map((invite) => (invite.code === inviteCode ? data : invite))
  );
});

export const revokeInvite = Effect.fn("ServerAccess.revokeInvite")(function* (
  serverRef: ServerRef,
  inviteCode: string
) {
  yield* request({
    type: "invites_revoke",
    data: { server_ref: serverRef, invite_code: inviteCode },
  });
  changeInvites(serverRef, (invites) =>
    invites.filter((invite) => invite.code !== inviteCode)
  );
});

export const loadBans = Effect.fn("ServerAccess.loadBans")(function* (
  serverRef: ServerRef
) {
  const { data } = yield* request({
    type: "bans_get_by_server",
    data: { server_ref: serverRef },
  });
  setState(serverAccessAtom, ({ bansByServerKey }) => ({
    bansByServerKey: { ...bansByServerKey, [resourceKey(serverRef)]: data },
  }));
});

export const createBan = Effect.fn("ServerAccess.createBan")(function* (
  serverRef: ServerRef,
  target: ServerBanTarget
) {
  const { data } = yield* request({
    type: "bans_create",
    data: { server_ref: serverRef, target },
  });
  changeBans(serverRef, (bans) => [
    data,
    ...bans.filter((ban) => !sameBanTarget(ban.target, target)),
  ]);
});

export const deleteBan = Effect.fn("ServerAccess.deleteBan")(function* (
  serverRef: ServerRef,
  target: ServerBanTarget
) {
  yield* request({
    type: "bans_delete",
    data: { server_ref: serverRef, target },
  }).pipe(
    // Already removed, such as by another admin
    Effect.catchTags({ RunelinkNotFoundError: () => Effect.void })
  );
  changeBans(serverRef, (bans) =>
    bans.filter((ban) => !sameBanTarget(ban.target, target))
  );
});

bindStoreToActiveAccount(() => {
  setState(serverAccessAtom, initialState);
});
