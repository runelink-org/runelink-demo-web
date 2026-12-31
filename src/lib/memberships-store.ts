import { resourceKey } from "@runelink/sdk";
import type {
  FullServerMembership,
  NewServerMembership,
  ResourceKey,
  ServerId,
  ServerMember,
  ServerMembership,
  ServerMembershipUpdate,
  ServerRef,
  UserRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import { fetchUntilCurrent } from "@/lib/fetch-until-current";
import { debugRunelink } from "@/lib/runelink-debug";
import {
  orderMemberships,
  removeMember,
  removeMembership,
  toServerMember,
  toServerMembership,
  upsertMember,
  upsertMembership,
} from "@/lib/membership-utils";
import { request, SessionChangedError } from "@/lib/runelink-session";
import {
  bindStoreToActiveAccount,
  bindStoreToSocket,
  membershipKey,
  sameResource,
  userRefKey,
} from "@/lib/runelink-store-utils";
import { cacheUsers } from "@/lib/users-store";

export type MembershipsState = {
  membershipsByUserRefKey: Record<string, readonly ServerMembership[]>;
  // Whether the host may list the account's memberships in another order, so
  // they need to be fetched again
  areMembershipsStale: boolean;
  // Whether the list loaded since connecting, with every change until then, so
  // that it doesn't have servers that were left
  areMembershipsCurrent: boolean;
  membersByServerKey: Record<ResourceKey<ServerId>, readonly ServerMember[]>;
  // False for those to load again, as after reconnecting
  hasFetchedMembersByServerKey: Record<ResourceKey<ServerId>, boolean>;
  isLoadingByServerKey: Record<ResourceKey<ServerId>, boolean>;
};

const initialState: MembershipsState = {
  membershipsByUserRefKey: {},
  areMembershipsStale: false,
  areMembershipsCurrent: false,
  membersByServerKey: {},
  hasFetchedMembersByServerKey: {},
  isLoadingByServerKey: {},
};

export const membershipsAtom = stateAtom(initialState);

// Changes with each account, so loads started for one are dropped
let accountGeneration = 0;
// Counts the memberships that changed, so that a list whose reply may predate
// one is fetched again
let changes = 0;

export function noteMembershipChanged(): void {
  changes += 1;
}

function setServerLoading(
  serverKey: ResourceKey<ServerId>,
  isLoading: boolean
): void {
  setState(membershipsAtom, (state) => ({
    isLoadingByServerKey: {
      ...state.isLoadingByServerKey,
      [serverKey]: isLoading,
    },
  }));
}

export const fetchMembershipsByUser = Effect.fn("Memberships.fetchByUser")(
  function* (userRef: UserRef) {
    const started = accountGeneration;
    const reply = yield* fetchUntilCurrent(
      () => changes,
      () => accountGeneration !== started,
      request({
        type: "memberships_get_by_user",
        data: { user_ref: userRef },
      }),
      ({ data }, isCurrent) => {
        setState(membershipsAtom, (state) => ({
          membershipsByUserRefKey: {
            ...state.membershipsByUserRefKey,
            [userRefKey(userRef)]: data,
          },
          areMembershipsStale: !isCurrent,
          areMembershipsCurrent: isCurrent,
        }));
      }
    );
    if (Option.isNone(reply)) return yield* new SessionChangedError();
    const { data } = reply.value;

    debugRunelink("fetched memberships by user", {
      userRef,
      servers: data.map((membership) => resourceKey(membership.server)),
    });

    return data;
  }
);

export const fetchMembersByServer = Effect.fn("Memberships.fetchMembers")(
  function* (serverRef: ServerRef) {
    const serverKey = resourceKey(serverRef);
    const started = accountGeneration;
    // Unless it is only loaded again, as the members still show then
    const { hasFetchedMembersByServerKey } = getState(membershipsAtom);
    setServerLoading(serverKey, !(serverKey in hasFetchedMembersByServerKey));
    yield* fetchUntilCurrent(
      () => changes,
      () => accountGeneration !== started,
      request({
        type: "memberships_get_members_by_server",
        data: { server_ref: serverRef },
      }),
      ({ data }) => {
        cacheUsers(data.map((member) => member.user));
        setState(membershipsAtom, (state) => ({
          membersByServerKey: {
            ...state.membersByServerKey,
            [serverKey]: data,
          },
          hasFetchedMembersByServerKey: {
            ...state.hasFetchedMembersByServerKey,
            [serverKey]: true,
          },
          isLoadingByServerKey: {
            ...state.isLoadingByServerKey,
            [serverKey]: false,
          },
        }));
      }
    ).pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          setServerLoading(serverKey, false);
        })
      )
    );
  }
);

export const createMembership = Effect.fn("Memberships.create")(function* (
  newMembership: NewServerMembership
) {
  const reply = yield* request({
    type: "memberships_create",
    data: { new_membership: newMembership },
  });
  applyMembershipUpsert(reply.data);
});

export const updateMembership = Effect.fn("Memberships.update")(function* (
  serverRef: ServerRef,
  userRef: UserRef,
  membershipUpdate: ServerMembershipUpdate
) {
  const reply = yield* request({
    type: "memberships_update",
    data: {
      server_ref: serverRef,
      user_ref: userRef,
      membership_update: membershipUpdate,
    },
  });
  applyMembershipUpsert(reply.data);
});

/**
 * Moves a server to an index among the active account's servers. The host sends
 * the new order as an update too, so the reply, which could arrive after the
 * update of a later move, isn't applied.
 */
export const moveServer = Effect.fn("Memberships.moveServer")(function* (
  serverRef: ServerRef,
  index: number
) {
  yield* request({
    type: "servers_move",
    data: {
      server_ref: { host: serverRef.host, id: serverRef.id },
      server_move: { index },
    },
  });
});

/** Puts the active account's servers in a new order. */
export function applyServerOrder(serverRefs: readonly ServerRef[]): void {
  noteMembershipChanged();
  setState(membershipsAtom, (state) => ({
    membershipsByUserRefKey: Object.fromEntries(
      Object.entries(state.membershipsByUserRefKey).map(
        ([userKey, memberships]) => [
          userKey,
          orderMemberships(memberships, serverRefs),
        ]
      )
    ),
  }));
}

/** Applies a membership to the lists that are loaded. */
export function applyMembershipUpsert(membership: FullServerMembership): void {
  noteMembershipChanged();
  cacheUsers([membership.user]);
  const state = getState(membershipsAtom);
  const userKey = userRefKey(membership.user);
  const serverKey = resourceKey(membership.server);
  if (
    !(userKey in state.membershipsByUserRefKey) &&
    !(serverKey in state.membersByServerKey)
  ) {
    debugRunelink("skip membership_upserted", {
      serverKey,
      user: membership.user,
    });
    return;
  }

  debugRunelink("apply membership_upserted", {
    serverKey,
    user: membership.user,
  });

  // It's shown last until then, but the host may order it before others that
  // were joined around the same time
  const isNew =
    userKey in state.membershipsByUserRefKey &&
    !state.membershipsByUserRefKey[userKey].some(({ server }) =>
      sameResource(server, membership.server)
    );
  setState(membershipsAtom, (currentState) => ({
    ...(isNew && { areMembershipsStale: true }),
    ...(userKey in currentState.membershipsByUserRefKey && {
      membershipsByUserRefKey: {
        ...currentState.membershipsByUserRefKey,
        [userKey]: upsertMembership(
          currentState.membershipsByUserRefKey[userKey] ?? [],
          toServerMembership(membership)
        ),
      },
    }),
    ...(serverKey in currentState.membersByServerKey && {
      membersByServerKey: {
        ...currentState.membersByServerKey,
        [serverKey]: upsertMember(
          currentState.membersByServerKey[serverKey] ?? [],
          toServerMember(membership)
        ),
      },
    }),
  }));
}

// Memberships this client is deleting, whose deletion updates can arrive
// before the reply
const deletingMemberships = new Set<string>();

export function isDeletingMembership(
  serverRef: ServerRef,
  userRef: UserRef
): boolean {
  return deletingMemberships.has(membershipKey(serverRef, userRef));
}

export const deleteMembership = Effect.fn("Memberships.delete")(function* (
  serverRef: ServerRef,
  userRef: UserRef
) {
  const userKey = userRefKey(userRef);
  const serverKey = resourceKey(serverRef);
  const key = membershipKey(serverRef, userRef);
  deletingMemberships.add(key);
  yield* request({
    type: "memberships_delete",
    data: {
      server_ref: serverRef,
      user_ref: userRef,
    },
  }).pipe(
    // Already removed, such as by an admin or another tab
    Effect.catchTags({ RunelinkNotFoundError: () => Effect.void }),
    Effect.ensuring(Effect.sync(() => deletingMemberships.delete(key)))
  );

  setState(membershipsAtom, (state) => ({
    membershipsByUserRefKey: {
      ...state.membershipsByUserRefKey,
      [userKey]: removeMembership(
        state.membershipsByUserRefKey[userKey] ?? [],
        serverRef
      ),
    },
    membersByServerKey: {
      ...state.membersByServerKey,
      [serverKey]: removeMember(
        state.membersByServerKey[serverKey] ?? [],
        userRef
      ),
    },
  }));
});

bindStoreToActiveAccount(() => {
  accountGeneration += 1;
  setState(membershipsAtom, initialState);
});

// Changes to memberships and members, such as their server profiles, may have
// been missed
bindStoreToSocket(() => {
  setState(membershipsAtom, ({ hasFetchedMembersByServerKey }) => ({
    areMembershipsCurrent: false,
    hasFetchedMembersByServerKey: Rec.map(
      hasFetchedMembersByServerKey,
      () => false
    ),
  }));
});
