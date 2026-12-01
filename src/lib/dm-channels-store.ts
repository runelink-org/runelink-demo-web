import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type {
  DmChannel,
  DmChannelId,
  DmChannelMember,
  DmChannelMembership,
  DmChannelRef,
  FullDmChannelMembership,
  NewDmChannel,
  NewDmChannelMembership,
  ResourceKey,
  UserRef,
} from "@runelink/sdk";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { sameUserRef } from "@/lib/account-storage";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { primaryOneToOneDm } from "@/lib/dm-display";
import { fetchUntilCurrent } from "@/lib/fetch-until-current";
import {
  removeMember,
  upsertDmMembershipEntry,
  upsertMember,
} from "@/lib/membership-utils";
import { removeTextChannelState } from "@/lib/messages-store";
import { navigationAtom } from "@/lib/navigation-store";
import { omitRecordKey } from "@/lib/record";
import { requestFailureMessage } from "@/lib/request-failure";
import {
  compareResourceVersions,
  newestResource,
} from "@/lib/resource-version";
import {
  NotConnectedError,
  request,
  SessionChangedError,
} from "@/lib/runelink-session";
import type { RequestFailure, RunelinkSession } from "@/lib/runelink-session";
import {
  bindStoreToActiveAccount,
  bindStoreToSocket,
  membershipKey,
  sameResource,
  userRefKey,
} from "@/lib/runelink-store-utils";

type DmChannelsState = {
  // The active account's memberships, most recent first, once loaded
  memberships: readonly DmChannelMembership[] | null;
  // Whether the memberships need listing, such as before they load, after
  // reconnecting, or when they miss a DM channel the account is in
  areMembershipsStale: boolean;
  // Why the memberships failed to load, until they are loaded again
  membershipsError: string | null;
  membersByDmChannelKey: Record<
    ResourceKey<DmChannelId>,
    readonly DmChannelMember[]
  >;
  isLoadingMembersByDmChannelKey: Record<ResourceKey<DmChannelId>, boolean>;
};

const initialState: DmChannelsState = {
  memberships: null,
  areMembershipsStale: true,
  membershipsError: null,
  membersByDmChannelKey: {},
  isLoadingMembersByDmChannelKey: {},
};

export const dmChannelsAtom = stateAtom(initialState);

type Shared<A> = Deferred.Deferred<A, RequestFailure>;

// Count the changes to the account's memberships and to each DM channel's
// members, including before they load, so that a list whose reply may predate
// one is fetched again
let membershipsGeneration = 0;
const membersGenerationByKey = new Map<ResourceKey<DmChannelId>, number>();
// The loads and opens in flight. Each is replaced when its results would no
// longer belong to the state, so that they are dropped rather than applied.
let membershipsLoads = new Map<
  "memberships",
  Shared<readonly DmChannelMembership[]>
>();
let membersLoads = new Map<
  ResourceKey<DmChannelId>,
  Shared<Option.Option<readonly DmChannelMember[]>>
>();
let openingOneToOneDms = new Map<string, Shared<DmChannel>>();
// The DM channels the account is leaving, whose deletion updates can arrive
// before the reply
const leavingDmChannels = new Set<string>();

function noteMembershipsChanged(): void {
  membershipsGeneration += 1;
}

function noteMembersChanged(key: ResourceKey<DmChannelId>): void {
  membersGenerationByKey.set(key, (membersGenerationByKey.get(key) ?? 0) + 1);
}

function getAccount(): UserRef | null {
  return authAtom.pipe(getState, getActiveAccount);
}

function isActiveAccount(userRef: UserRef): boolean {
  return sameUserRef(userRef, getAccount());
}

// Runs an effect once for the callers that share a key, which all get its
// result
function shareInFlight<K, A, R>(
  inFlight: Map<K, Shared<A>>,
  key: K,
  effect: Effect.Effect<A, RequestFailure, R>
): Effect.Effect<A, RequestFailure, R> {
  return Effect.suspend(() => {
    const pending = inFlight.get(key);
    if (pending) return Deferred.await(pending);
    const result = Deferred.makeUnsafe<A, RequestFailure>();
    inFlight.set(key, result);
    return Deferred.into(effect, result).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (inFlight.get(key) === result) inFlight.delete(key);
        })
      ),
      Effect.andThen(Deferred.await(result))
    );
  });
}

export function findDmMembership(
  memberships: readonly DmChannelMembership[] | null,
  dmChannelRef: DmChannelRef
): DmChannelMembership | undefined {
  return memberships?.find((membership) =>
    sameResource(membership.dm_channel, dmChannelRef)
  );
}

/** Notes that the account is in a DM channel its memberships miss. */
export function markDmMembershipsStale(): void {
  noteMembershipsChanged();
  setState(dmChannelsAtom, { areMembershipsStale: true });
}

/** Applies a newer version of a DM channel the account is in. */
export function applyDmChannelUpsert(dmChannel: DmChannel): void {
  const current = findDmMembership(
    getState(dmChannelsAtom).memberships,
    dmChannel
  )?.dm_channel;
  // A version the client already has changes nothing, so it doesn't make a
  // listing fetch again
  if (current && compareResourceVersions(dmChannel, current) <= 0) return;
  noteMembershipsChanged();
  setState(dmChannelsAtom, (state) => ({
    memberships: withDmChannel(state.memberships, dmChannel),
  }));
}

function withDmChannel(
  memberships: readonly DmChannelMembership[] | null,
  dmChannel: DmChannel
): readonly DmChannelMembership[] | null {
  return (
    memberships?.map((membership) =>
      sameResource(membership.dm_channel, dmChannel)
        ? {
            ...membership,
            dm_channel: newestResource(dmChannel, membership.dm_channel),
          }
        : membership
    ) ?? null
  );
}

/** Applies a membership of a DM channel, the account's own or a member's. */
export function applyDmMembershipUpsert(
  membership: FullDmChannelMembership
): void {
  const key = resourceKey(membership.dm_channel);
  const isOwn = isActiveAccount(membership.user);
  // Hosts send a DM channel's own changes separately, so another member's
  // membership doesn't change the account's
  if (isOwn) noteMembershipsChanged();
  noteMembersChanged(key);
  setState(dmChannelsAtom, (state) => {
    const members = state.membersByDmChannelKey[key];
    return {
      memberships:
        isOwn && state.memberships !== null
          ? upsertDmMembershipEntry(state.memberships, {
              dm_channel: membership.dm_channel,
              user_ref: {
                name: membership.user.name,
                host: membership.user.host,
              },
              role: membership.role,
              joined_at: membership.joined_at,
              updated_at: membership.updated_at,
              synced_at: membership.synced_at,
            })
          : withDmChannel(state.memberships, membership.dm_channel),
      ...(members !== undefined && {
        membersByDmChannelKey: {
          ...state.membersByDmChannelKey,
          [key]: upsertMember(members, {
            user: membership.user,
            role: membership.role,
            joined_at: membership.joined_at,
            updated_at: membership.updated_at,
          }),
        },
      }),
    };
  });
}

/** Removes a member from a DM channel's loaded members. */
export function applyDmMemberRemoved(
  dmChannelRef: DmChannelRef,
  userRef: UserRef
): void {
  const key = resourceKey(dmChannelRef);
  noteMembersChanged(key);
  setState(dmChannelsAtom, (state) => {
    const members = state.membersByDmChannelKey[key];
    return members === undefined
      ? {}
      : {
          membersByDmChannelKey: {
            ...state.membersByDmChannelKey,
            [key]: removeMember(members, userRef),
          },
        };
  });
}

/**
 * Removes a DM channel the account is no longer in and everything loaded for
 * it. Leaving does this on the reply, so that the update, which may come
 * later, has nothing left to do.
 */
export function removeDmChannelState(
  dmChannelRef: DmChannelRef,
  dmChannel = findDmMembership(
    getState(dmChannelsAtom).memberships,
    dmChannelRef
  )?.dm_channel
): void {
  const key = resourceKey(dmChannelRef);
  if (dmChannel) {
    removeTextChannelState([resourceKey(textChannelRefOf(dmChannel))]);
  }
  membersLoads.delete(key);
  noteMembershipsChanged();
  noteMembersChanged(key);
  setState(dmChannelsAtom, (state) => ({
    memberships:
      state.memberships?.filter(
        (membership) => !sameResource(membership.dm_channel, dmChannelRef)
      ) ?? null,
    membersByDmChannelKey: omitRecordKey(state.membersByDmChannelKey, key),
    isLoadingMembersByDmChannelKey: omitRecordKey(
      state.isLoadingMembersByDmChannelKey,
      key
    ),
  }));
  setState(navigationAtom, (state) => ({
    selectedDmChannelRef: sameResource(state.selectedDmChannelRef, dmChannelRef)
      ? null
      : state.selectedDmChannelRef,
  }));
}

/**
 * The account's current DM channel memberships, listed unless they are loaded
 * and not stale. Concurrent callers share one listing, which also removes
 * everything loaded for DM channels the account is no longer in, such as one
 * it was removed from while disconnected.
 */
export const loadDmMemberships: Effect.Effect<
  readonly DmChannelMembership[],
  RequestFailure,
  RunelinkSession
> = Effect.suspend(() => {
  const state = getState(dmChannelsAtom);
  if (state.memberships !== null && !state.areMembershipsStale) {
    return Effect.succeed(state.memberships);
  }
  const account = getAccount();
  if (!account) return Effect.fail(new NotConnectedError());
  const loads = membershipsLoads;
  const isDiscarded = () => loads !== membershipsLoads;
  setState(dmChannelsAtom, { membershipsError: null });
  return shareInFlight(
    loads,
    "memberships",
    fetchUntilCurrent(
      () => membershipsGeneration,
      isDiscarded,
      request({
        type: "dm_memberships_get_by_user",
        data: { user_ref: account },
      }),
      ({ data: memberships }, isCurrent) => {
        for (const { dm_channel: dmChannel } of getState(dmChannelsAtom)
          .memberships ?? []) {
          if (findDmMembership(memberships, dmChannel) === undefined) {
            removeDmChannelState(dmChannel, dmChannel);
          }
        }
        // A reply that may predate a change leaves them to be listed again
        setState(dmChannelsAtom, {
          memberships,
          areMembershipsStale: !isCurrent,
        });
      }
    ).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new SessionChangedError()),
          onSome: () =>
            Effect.succeed(getState(dmChannelsAtom).memberships ?? []),
        })
      ),
      Effect.tapError((error) =>
        isDiscarded()
          ? Effect.void
          : Effect.logWarning("Failed to load DMs", error).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  setState(dmChannelsAtom, {
                    membershipsError: requestFailureMessage(error),
                  });
                })
              )
            )
      ),
      Effect.withSpan("DmChannels.loadMemberships")
    )
  );
});

function setMembersLoading(
  key: ResourceKey<DmChannelId>,
  isLoading: boolean
): void {
  setState(dmChannelsAtom, (state) => ({
    isLoadingMembersByDmChannelKey: {
      ...state.isLoadingMembersByDmChannelKey,
      [key]: isLoading,
    },
  }));
}

/**
 * Lists a DM channel's members. Concurrent callers share one listing, whose
 * members are dropped rather than applied once the account leaves the DM
 * channel or changes, which leaves none.
 */
export const fetchDmMembers = Effect.fn("DmChannels.fetchMembers")(function* (
  dmChannelRef: DmChannelRef
) {
  const key = resourceKey(dmChannelRef);
  const loads = membersLoads;
  return yield* shareInFlight(
    loads,
    key,
    Effect.suspend(() => {
      // The listing just shared, which is replaced or removed once its
      // members would no longer belong to the state
      const load = loads.get(key);
      const isDiscarded = () =>
        loads !== membersLoads || loads.get(key) !== load;
      setMembersLoading(key, true);
      return fetchUntilCurrent(
        () => membersGenerationByKey.get(key) ?? 0,
        isDiscarded,
        request({
          type: "dm_memberships_get_members_by_dm_channel",
          data: { dm_channel_ref: dmChannelRef },
        }),
        ({ data }) => {
          setState(dmChannelsAtom, (state) => ({
            membersByDmChannelKey: {
              ...state.membersByDmChannelKey,
              [key]: data,
            },
          }));
        }
      ).pipe(
        Effect.map(Option.map(({ data }) => data)),
        Effect.ensuring(
          Effect.sync(() => {
            if (!isDiscarded()) setMembersLoading(key, false);
          })
        )
      );
    })
  );
});

/** Creates a DM channel with the account on its home host. */
const createDmChannel = Effect.fn("DmChannels.create")(function* (
  newDmChannel: NewDmChannel,
  account: UserRef
) {
  const reply = yield* request({
    type: "dm_channels_create",
    data: { new_dm_channel: newDmChannel, target_host: null },
  });
  const dmChannel = reply.data;
  if (!isActiveAccount(account)) return yield* new SessionChangedError();
  // The reply has no membership, so the account's is added from the DM
  // channel, even before the memberships load
  noteMembershipsChanged();
  setState(dmChannelsAtom, (state) => ({
    memberships: upsertDmMembershipEntry(state.memberships ?? [], {
      dm_channel: dmChannel,
      user_ref: { name: account.name, host: account.host },
      // A group's creator is its first admin
      role: dmChannel.kind === "group" ? "admin" : "member",
      joined_at: dmChannel.created_at,
      updated_at: dmChannel.created_at,
      synced_at: null,
    }),
  }));
  return dmChannel;
});

/**
 * Starts a group, or opens the account's primary one-to-one DM channel with a
 * user, starting one if there is none. Opening the same one again meanwhile,
 * such as by clicking twice, opens it once.
 */
export const openDmChannel = Effect.fn("DmChannels.open")(function* (
  newDmChannel: NewDmChannel
) {
  const account = getAccount();
  if (!account) return yield* new NotConnectedError();
  if (newDmChannel.kind === "group") {
    return yield* createDmChannel(newDmChannel, account);
  }
  return yield* shareInFlight(
    openingOneToOneDms,
    userRefKey(newDmChannel.user_ref),
    Effect.gen(function* () {
      // An existing DM channel can only be found in current memberships
      const memberships = yield* loadDmMemberships;
      const existing = primaryOneToOneDm(
        memberships.map((membership) => membership.dm_channel),
        account,
        newDmChannel.user_ref
      );
      return existing ?? (yield* createDmChannel(newDmChannel, account));
    })
  );
});

export const updateDmChannelTitle = Effect.fn("DmChannels.updateTitle")(
  function* (dmChannel: DmChannel, title: string | null) {
    const reply = yield* request({
      type: "dm_channels_update",
      data: {
        dm_channel_ref: dmChannel,
        dm_channel_update: {
          expected_updated_at: dmChannel.updated_at,
          title,
        },
      },
    });
    applyDmChannelUpsert(reply.data);
    return reply.data;
  }
);

export const upsertDmMembership = Effect.fn("DmChannels.upsertMembership")(
  function* (newMembership: NewDmChannelMembership) {
    const reply = yield* request({
      type: "dm_memberships_upsert",
      data: { new_membership: newMembership },
    });
    applyDmMembershipUpsert(reply.data);
    return reply.data;
  }
);

/**
 * Adds a user to a group, unless they are already in it, as adding them again
 * would change their role. The members are listed first rather than read
 * from those loaded, which may miss changes made while disconnected.
 */
export const addDmMember = Effect.fn("DmChannels.addMember")(function* (
  groupRef: DmChannelRef,
  userRef: UserRef
) {
  const members = yield* fetchDmMembers(groupRef);
  if (Option.isNone(members)) return yield* new SessionChangedError();
  if (members.value.some((member) => sameUserRef(member.user, userRef))) {
    return "already-member" as const;
  }
  return yield* upsertDmMembership({
    dm_channel_ref: groupRef,
    user_ref: userRef,
    role: "member",
  }).pipe(
    Effect.as("added" as const),
    // The group was just listed, so the user is what the host didn't find
    Effect.catchTags({
      RunelinkNotFoundError: () => Effect.succeed("unknown-user" as const),
    })
  );
});

function deleteDmMembershipRequest(
  dmChannelRef: DmChannelRef,
  userRef: UserRef
) {
  return request({
    type: "dm_memberships_delete",
    data: { dm_channel_ref: dmChannelRef, user_ref: userRef },
  }).pipe(
    // Already removed, such as by an admin or another tab
    Effect.catchTags({ RunelinkNotFoundError: () => Effect.void })
  );
}

/** Removes another member from a group. */
export const deleteDmMembership = Effect.fn("DmChannels.deleteMembership")(
  function* (dmChannelRef: DmChannelRef, userRef: UserRef) {
    yield* deleteDmMembershipRequest(dmChannelRef, userRef);
    applyDmMemberRemoved(dmChannelRef, userRef);
  }
);

export function isLeavingDmChannel(
  dmChannelRef: DmChannelRef,
  userRef: UserRef
): boolean {
  return leavingDmChannels.has(membershipKey(dmChannelRef, userRef));
}

/** Leaves a group and removes everything loaded for it. */
export const leaveDmChannel = Effect.fn("DmChannels.leave")(function* (
  dmChannel: DmChannel
) {
  const account = getAccount();
  if (!account) return yield* new NotConnectedError();
  const key = membershipKey(dmChannel, account);
  leavingDmChannels.add(key);
  yield* deleteDmMembershipRequest(dmChannel, account).pipe(
    Effect.ensuring(Effect.sync(() => leavingDmChannels.delete(key)))
  );
  if (isActiveAccount(account)) removeDmChannelState(dmChannel, dmChannel);
});

bindStoreToActiveAccount(() => {
  membershipsLoads = new Map();
  membersLoads = new Map();
  openingOneToOneDms = new Map();
  noteMembershipsChanged();
  setState(dmChannelsAtom, initialState);
});
// Updates may be missed while disconnected, so the account's DMs are listed
// again after reconnecting, and a listing in flight fails without an error
// that would keep them from listing
bindStoreToSocket(() => {
  membershipsLoads = new Map();
  setState(dmChannelsAtom, {
    areMembershipsStale: true,
    membershipsError: null,
  });
});
