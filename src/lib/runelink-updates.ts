import { omitRecordKey, omitRecordKeys } from "./record";
import {
  applyCall,
  markCallsStale,
  removeCalls,
  removeServerCalls,
} from "@/lib/calls-store";
import { captureChannelNavigationUpdate } from "@/lib/channel-navigation-hints";
import { compareResourceVersions } from "./resource-version";
import { creationOrder, mergeMessages } from "./message-cache";
import {
  serverRefOf,
  resourceKey,
  textChannelRefOf,
  voiceChannelRefOf,
} from "@runelink/sdk";
import type {
  DmChannel,
  DmChannelRef,
  Message,
  ServerChannelId,
  ServerRef,
  TextChannelRef,
  Server,
  ServerChannel,
  UserRef,
  WsUpdate,
} from "@runelink/sdk";
import { storeAssetUrls } from "@/lib/assets-store";
import { getState, setState } from "@/lib/atom-registry";
import { isDeletingAccount } from "@/lib/account-deletion";
import { channelsAtom } from "@/lib/channel-state";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { sameUserRef } from "@/lib/account-storage";
import {
  applyDmChannelUpsert,
  applyDmMemberRemoved,
  applyDmMembershipUpsert,
  dmChannelsAtom,
  findDmMembership,
  isLeavingDmChannel,
  markDmMembershipsStale,
  removeDmChannelState,
} from "@/lib/dm-channels-store";
import { dmChannelName } from "@/lib/dm-display";
import { removeDocuments } from "@/lib/documents-store";
import { postListsAtom, removePostLists } from "@/lib/post-list-store";
import {
  applyChannelUpserts,
  removeChannelFromCaches,
} from "@/lib/channels-store";
import { removeMember, removeMembership } from "@/lib/membership-utils";
import {
  applyMembershipUpsert,
  applyServerOrder,
  isDeletingMembership,
  membershipsAtom,
  noteMembershipChanged,
} from "@/lib/memberships-store";
import {
  closeMessageEdit,
  updateReplyTarget,
} from "@/lib/message-composer-store";
import { isDm, noteNewDmChannel, playMessageSound } from "@/lib/message-sound";
import {
  isDeletingMessage,
  messagesAtom,
  noteMessageReceived,
  removeTextChannelState,
} from "@/lib/messages-store";
import { navigationAtom } from "@/lib/navigation-store";
import {
  applyChosenPresenceStatus,
  applyPresenceStatus,
} from "@/lib/presence-store";
import { applyProfileUpsert } from "@/lib/profiles-store";
import {
  channelRefOf,
  sameResource,
  userRefKey,
  ownedTextChannelRefOf,
} from "@/lib/runelink-store-utils";
import {
  applyReadPositions,
  markReadPositionsForReload,
  noteMessageForReadPositions,
  removeReadPositions,
} from "@/lib/read-positions-store";
import { debugRunelink } from "@/lib/runelink-debug";
import {
  applyThreadUpsert,
  noteThreadMessage,
  removeDeletedThread,
  removeThreadsOf,
} from "@/lib/threads-store";
import { applyChannelTyping, applyMessageSent } from "@/lib/typing-store";
import { noteServerChanged, serversAtom } from "@/lib/servers-store";
import {
  applyUserUpsert,
  cacheMessageAuthors,
  markUserDeleted,
  usersAtom,
} from "@/lib/users-store";

// Set by the app, so the stores that use this module never import UI code.
let notify: ((message: string) => void) | undefined;

export function setUpdateNotifier(
  notifier: ((message: string) => void) | undefined
): void {
  notify = notifier;
}

function isLoadedServer(serverRef: ServerRef): boolean {
  const state = getState(serversAtom);
  const key = resourceKey(serverRef);
  return key in state.serverByKey || key in state.serverWithChannelsByKey;
}

function voiceChannelKeys(channel: ServerChannel) {
  return channel.kind === "voice"
    ? [resourceKey(voiceChannelRefOf(channel))]
    : [];
}

/**
 * Removes a server and everything loaded for it. Deleting it does this on the
 * reply, so that the update, which may come later, has nothing left to do.
 */
export function removeServerState(serverRef: ServerRef): void {
  noteMembershipChanged();
  noteServerChanged();
  const serverKey = resourceKey(serverRef);
  // A channel in both stores is listed twice
  const deletedChannels = [
    ...(getState(channelsAtom).channelsByServerKey[serverKey] ?? []),
    ...(getState(serversAtom).serverWithChannelsByKey[serverKey]?.channels ??
      []),
  ];

  setState(membershipsAtom, (state) => ({
    membershipsByUserRefKey: Object.fromEntries(
      Object.entries(state.membershipsByUserRefKey).map(
        ([userKey, memberships]) => [
          userKey,
          removeMembership(memberships, serverRef),
        ]
      )
    ),
    membersByServerKey: omitRecordKey(state.membersByServerKey, serverKey),
    hasFetchedMembersByServerKey: omitRecordKey(
      state.hasFetchedMembersByServerKey,
      serverKey
    ),
  }));
  removeTextChannelState(
    deletedChannels.flatMap((channel) => {
      const textChannelRef = ownedTextChannelRefOf(channel);
      return textChannelRef ? [resourceKey(textChannelRef)] : [];
    })
  );
  removeServerCalls(serverRef, deletedChannels.flatMap(voiceChannelKeys));
  removeDocuments(deletedChannels.map(resourceKey));
  removePostLists(deletedChannels.map(resourceKey));
  removeThreadsOf(serverRef);
  setState(channelsAtom, (state) => ({
    channelsByServerKey: omitRecordKey(state.channelsByServerKey, serverKey),
    channelByKey: omitRecordKeys(
      state.channelByKey,
      (state.channelsByServerKey[serverKey] ?? []).map(resourceKey)
    ),
  }));
  setState(navigationAtom, (state) => ({
    selectedServerRef: sameResource(state.selectedServerRef, serverRef)
      ? null
      : state.selectedServerRef,
    selectedChannelIdByServerKey: omitRecordKey(
      state.selectedChannelIdByServerKey,
      serverKey
    ),
  }));
  setState(serversAtom, (state) => ({
    serverByKey: omitRecordKey(state.serverByKey, serverKey),
    serverWithChannelsByKey: omitRecordKey(
      state.serverWithChannelsByKey,
      serverKey
    ),
  }));
}

function handleDmChannelUpsert(dmChannel: DmChannel): void {
  const { memberships } = getState(dmChannelsAtom);
  if (findDmMembership(memberships, dmChannel) === undefined) {
    // Its messages may arrive before the DM is listed
    noteNewDmChannel(dmChannel);
    if (memberships !== null) {
      // A new DM channel's other members only receive the channel, so its
      // membership is listed again
      markDmMembershipsStale();
      return;
    }
  }
  applyDmChannelUpsert(dmChannel);
}

function handleDmMembershipDeleted(
  dmChannelRef: DmChannelRef,
  userRef: UserRef
): void {
  const activeAccount = authAtom.pipe(getState, getActiveAccount);
  if (!sameUserRef(activeAccount, userRef)) {
    applyDmMemberRemoved(dmChannelRef, userRef);
    return;
  }

  const dmChannelsState = getState(dmChannelsAtom);
  const membership = findDmMembership(
    dmChannelsState.memberships,
    dmChannelRef
  );
  const members =
    dmChannelsState.membersByDmChannelKey[resourceKey(dmChannelRef)];
  // Also while the DMs load, whose reply may predate this
  removeDmChannelState(dmChannelRef);
  if (
    membership &&
    !isLeavingDmChannel(dmChannelRef, userRef) &&
    !isDeletingAccount(userRef)
  ) {
    notify?.(
      `You're no longer in ${dmChannelName(membership.dm_channel, userRef, getState(usersAtom).userByRefKey, members)}.`
    );
  }
}

function handleMembershipDeleted(serverRef: ServerRef, userRef: UserRef): void {
  noteMembershipChanged();
  const state = getState(membershipsAtom);
  const activeAccount = authAtom.pipe(getState, getActiveAccount);
  const userKey = userRefKey(userRef);
  const serverKey = resourceKey(serverRef);
  const membership = (state.membershipsByUserRefKey[userKey] ?? []).find(
    (innerMembership) => resourceKey(innerMembership.server) === serverKey
  );
  const hasMembers = serverKey in state.membersByServerKey;

  if (!membership && !hasMembers) {
    debugRunelink("skip membership_deleted", { serverKey, userRef });
    return;
  }

  if (activeAccount !== null && userRefKey(activeAccount) === userKey) {
    debugRunelink("remove server state for active account membership_deleted", {
      serverKey,
      userRef,
    });
    // The server cache follows renames, unlike the membership
    const title = getState(serversAtom).serverByKey[serverKey]?.title;
    removeServerState(serverRef);
    if (
      membership &&
      !isDeletingMembership(serverRef, userRef) &&
      !isDeletingAccount(userRef)
    ) {
      notify?.(
        `You're no longer a member of ${title ?? membership.server.title}.`
      );
    }
    return;
  }

  debugRunelink("apply membership_deleted", { serverKey, userRef });

  setState(membershipsAtom, (currentState) => ({
    ...(membership && {
      membershipsByUserRefKey: {
        ...currentState.membershipsByUserRefKey,
        [userKey]: removeMembership(
          currentState.membershipsByUserRefKey[userKey] ?? [],
          serverRef
        ),
      },
    }),
    ...(hasMembers && {
      membersByServerKey: {
        ...currentState.membersByServerKey,
        [serverKey]: removeMember(
          currentState.membersByServerKey[serverKey] ?? [],
          userRef
        ),
      },
    }),
  }));
}

function handleServerUpsert(server: Server): void {
  const { serverByKey, serverWithChannelsByKey } = getState(serversAtom);
  const key = resourceKey(server);
  const previous = serverByKey[key] ?? serverWithChannelsByKey[key]?.server;
  if (previous != null && compareResourceVersions(previous, server) > 0) return;
  if (!isLoadedServer(server)) {
    // It may be loading, with a reply that predates this
    noteServerChanged();
    return;
  }

  setState(serversAtom, (state) => {
    const withChannels = state.serverWithChannelsByKey[key];
    return {
      serverByKey: { ...state.serverByKey, [key]: server },
      ...(withChannels != null && {
        serverWithChannelsByKey: {
          ...state.serverWithChannelsByKey,
          [key]: { ...withChannels, server },
        },
      }),
    };
  });
}

function handleChannelUpsert(channel: ServerChannel): void {
  noteServerChanged();
  const serverRef = serverRefOf(channel);
  if (!isLoadedServer(serverRef)) {
    return;
  }

  applyChannelUpserts(serverRef, [channel]);
}

/**
 * Removes a channel and everything loaded for it. Deleting it does this on the
 * reply, so that the update, which may come later, has nothing left to do.
 */
export function removeChannelState(
  serverRef: ServerRef,
  channelId: ServerChannelId
): void {
  noteServerChanged();
  if (!isLoadedServer(serverRef)) {
    return;
  }

  const serverKey = resourceKey(serverRef);
  const channelKey = resourceKey(channelRefOf(serverRef, channelId));
  const channel =
    getState(channelsAtom).channelByKey[channelKey] ??
    getState(serversAtom).serverWithChannelsByKey[serverKey]?.channels.find(
      (matchedChannel) => matchedChannel.id === channelId
    );
  const textChannelRef = channel && ownedTextChannelRefOf(channel);
  if (textChannelRef) {
    removeTextChannelState([resourceKey(textChannelRef)]);
  }
  if (channel) removeCalls(voiceChannelKeys(channel));
  removeDocuments([channelKey]);
  removePostLists([channelKey]);
  removeThreadsOf(serverRef, channelId);
  removeChannelFromCaches(serverRef, channelId);
  setState(navigationAtom, (state) => ({
    selectedChannelIdByServerKey: {
      ...state.selectedChannelIdByServerKey,
      [serverKey]:
        state.selectedChannelIdByServerKey[serverKey] === channelId
          ? null
          : (state.selectedChannelIdByServerKey[serverKey] ?? null),
    },
  }));
}

function isServerOrDmTextChannel(textChannelRef: TextChannelRef): boolean {
  if (isDm(resourceKey(textChannelRef))) return true;
  const isThisChannel = (channel: ServerChannel | undefined) =>
    channel !== undefined &&
    sameResource(ownedTextChannelRefOf(channel), textChannelRef);
  return (
    Object.values(getState(channelsAtom).channelByKey).some(isThisChannel) ||
    Object.values(getState(serversAtom).serverWithChannelsByKey).some(
      ({ channels }) => channels.some(isThisChannel)
    )
  );
}

function handleMessageUpsert(message: Message): void {
  captureChannelNavigationUpdate(message);
  const textChannelRef = textChannelRefOf(message);
  const textChannelKey = resourceKey(textChannelRef);
  const isServerOrDm = isServerOrDmTextChannel(textChannelRef);
  if (noteMessageForReadPositions(message, isServerOrDm)) {
    playMessageSound(textChannelKey);
  }
  noteThreadMessage(message, isServerOrDm);
  // Before channels that aren't loaded return, as a forum's posts edit their
  // starters
  if (
    message.deleted_at !== null &&
    closeMessageEdit(message) &&
    !isDeletingMessage(message)
  ) {
    notify?.("The message you were editing was deleted.");
  }
  const loadedMessages: readonly Message[] | undefined =
    getState(messagesAtom).messagesByTextChannelKey[textChannelKey];
  if (loadedMessages === undefined) return;
  cacheMessageAuthors([message]);
  // Only a message newer than every loaded one is new: edits, deletions, and
  // saves without changes are of older messages. In channels that aren't
  // loaded, the author's own client ends their typing soon after.
  const latest = loadedMessages.at(-1);
  if (
    message.author !== null &&
    message.edited_at === null &&
    message.deleted_at === null &&
    (latest === undefined || creationOrder(latest, message) < 0)
  ) {
    applyMessageSent(textChannelRef, message.author);
  }

  updateReplyTarget(message);
  noteMessageReceived(textChannelKey);
  setState(messagesAtom, (state) => ({
    messagesByTextChannelKey: {
      ...state.messagesByTextChannelKey,
      [textChannelKey]: mergeMessages(
        state.messagesByTextChannelKey[textChannelKey] ?? [],
        [message]
      ),
    },
  }));
}

// Applies an update to the data this client has loaded. Replies to this
// client's own edits are applied the same way.
export function handleRunelinkUpdate(update: WsUpdate): void {
  debugRunelink("ws update", update);
  switch (update.type) {
    case "user_upserted": {
      applyUserUpsert(update.data);
      break;
    }
    case "user_deleted": {
      markUserDeleted(update.data.user_ref);
      break;
    }
    case "membership_upserted": {
      applyMembershipUpsert(update.data);
      break;
    }
    case "membership_deleted": {
      handleMembershipDeleted(update.data.server_ref, update.data.user_ref);
      break;
    }
    case "server_upserted": {
      handleServerUpsert(update.data);
      break;
    }
    case "server_deleted": {
      // Even if it isn't loaded, since the account's memberships list it
      removeServerState(update.data.server_ref);
      break;
    }
    case "servers_moved": {
      applyServerOrder(update.data.server_refs);
      break;
    }
    case "channel_upserted": {
      handleChannelUpsert(update.data);
      break;
    }
    case "channel_deleted": {
      removeChannelState(update.data.server_ref, update.data.channel_id);
      break;
    }
    case "asset_urls_updated": {
      storeAssetUrls(update.data.host, update.data);
      break;
    }
    case "message_upserted": {
      handleMessageUpsert(update.data);
      break;
    }
    case "profile_upserted": {
      applyProfileUpsert(update.data);
      break;
    }
    case "dm_channel_upserted": {
      handleDmChannelUpsert(update.data);
      break;
    }
    case "dm_channel_deleted": {
      removeDmChannelState(update.data.dm_channel_ref);
      break;
    }
    case "dm_membership_upserted": {
      applyDmMembershipUpsert(update.data);
      break;
    }
    case "dm_membership_deleted": {
      handleDmMembershipDeleted(
        update.data.dm_channel_ref,
        update.data.user_ref
      );
      break;
    }
    case "presence_status_updated": {
      applyPresenceStatus(update.data);
      break;
    }
    case "chosen_presence_status_updated": {
      applyChosenPresenceStatus(update.data.status);
      break;
    }
    case "presence_typing_updated": {
      applyChannelTyping(update.data);
      break;
    }
    case "read_positions_updated": {
      applyReadPositions(update.data);
      break;
    }
    case "read_positions_deleted": {
      removeReadPositions(update.data.text_channel_refs);
      break;
    }
    case "read_positions_stale": {
      markReadPositionsForReload();
      break;
    }
    case "thread_upserted": {
      const serverRef = serverRefOf(update.data);
      const channelRef = channelRefOf(serverRef, update.data.parent_channel_id);
      if (
        isLoadedServer(serverRef) ||
        // A forum's posts can load before its server
        resourceKey(channelRef) in getState(postListsAtom)
      ) {
        applyThreadUpsert(update.data);
      }
      break;
    }
    case "thread_deleted": {
      removeDeletedThread({
        host: update.data.server_ref.host,
        id: update.data.thread_id,
        text_channel_id: update.data.text_channel_id,
      });
      break;
    }
    case "call_updated": {
      applyCall(update.data);
      break;
    }
    case "calls_stale": {
      markCallsStale(update.data.host);
      break;
    }
  }
}
