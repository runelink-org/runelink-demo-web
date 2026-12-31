import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type {
  ResourceId,
  ResourceRef,
  ServerChannel,
  ServerChannelId,
  ServerChannelRef,
  ServerRef,
  Host,
  TextChannelRef,
  UserRef,
} from "@runelink/sdk";
import { accountStorageKey, sameUserRef } from "@/lib/account-storage";
import { appAtomRegistry, getState } from "@/lib/atom-registry";
import {
  authAtom,
  getActiveAccount,
  getActiveAccountAuth,
} from "@/lib/auth-store";
import { connectionAtom } from "@/lib/runelink-session";

export type TargetHost = Host | null;

export type TextServerChannel = Extract<ServerChannel, { kind: "text" }>;
export type ForumServerChannel = Extract<ServerChannel, { kind: "forum" }>;
export type DocumentServerChannel = Extract<
  ServerChannel,
  { kind: "document" }
>;
export type VoiceServerChannel = Extract<ServerChannel, { kind: "voice" }>;
/** A channel that threads are started beneath. */
export type ParentServerChannel = TextServerChannel | ForumServerChannel;

export function isParentChannel(
  channel: ServerChannel
): channel is ParentServerChannel {
  return channel.kind === "text" || channel.kind === "forum";
}

export function userRefKey(userRef: UserRef): string {
  return accountStorageKey(userRef);
}

/** The key of a user's membership of a server or DM channel. */
export function membershipKey<Id extends ResourceId>(
  resourceRef: ResourceRef<Id>,
  userRef: UserRef
): string {
  return `${resourceKey(resourceRef)}/${userRefKey(userRef)}`;
}

// Channels are on the host of their server
export function channelRefOf(
  serverRef: ServerRef,
  channelId: ServerChannelId
): ServerChannelRef {
  return { host: serverRef.host, id: channelId };
}

export function sameResource<Id extends ResourceId>(
  a: ResourceRef<Id> | null,
  b: ResourceRef<Id> | null
): boolean {
  if (a == null || b == null) return a === b;
  return a.host === b.host && a.id === b.id;
}

/**
 * The text channel a channel owns, if it is a text channel, or a forum,
 * whose text channel holds its posts' starter messages.
 */
export function ownedTextChannelRefOf(
  channel: ServerChannel
): TextChannelRef | null {
  return isParentChannel(channel) ? textChannelRefOf(channel) : null;
}

export function bindStoreToActiveAccount(reset: () => void): () => void {
  let previousAccount = authAtom.pipe(getState, getActiveAccount);
  let previousHasAuth = Boolean(authAtom.pipe(getState, getActiveAccountAuth));

  return appAtomRegistry.subscribe(authAtom, (state) => {
    const nextAccount = getActiveAccount(state);
    const nextHasAuth = Boolean(getActiveAccountAuth(state));
    const accountChanged =
      previousAccount == null
        ? nextAccount != null
        : nextAccount == null || !sameUserRef(previousAccount, nextAccount);
    const authChanged = previousHasAuth !== nextHasAuth;

    previousAccount = nextAccount;
    previousHasAuth = nextHasAuth;

    if (accountChanged || authChanged) {
      reset();
    }
  });
}

/** Resets state that belongs to the socket rather than the account.
 *
 * Hosts send a socket what it should know as soon as it authenticates, which
 * can be before the reply to its authentication request, so state from an
 * earlier socket is dropped before authenticating again. Only a change of
 * status drops it, since other writes to the connection can come while it is
 * still authenticating.
 *
 * A login saves its account only after the socket authenticated, which keeps
 * what its host already sent. Switching to another account drops it while the
 * old socket is still open. */
export function bindStoreToSocket(reset: () => void): void {
  let previousStatus = getState(connectionAtom).status;
  appAtomRegistry.subscribe(connectionAtom, ({ status }) => {
    if (status !== previousStatus && status !== "connected") {
      reset();
    }
    previousStatus = status;
  });
  bindStoreToActiveAccount(() => {
    const { connectedAccount } = getState(connectionAtom);
    if (
      !sameUserRef(connectedAccount, authAtom.pipe(getState, getActiveAccount))
    ) {
      reset();
    }
  });
}
