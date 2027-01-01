import { resourceKey } from "@runelink/sdk";
import type {
  CallParticipant,
  ChannelCall,
  Host,
  HostCalls,
  ResourceKey,
  ServerRef,
  VoiceChannelId,
  VoiceChannelRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { sameUserRef } from "@/lib/account-storage";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { omitRecordKeys } from "@/lib/record";
import { request } from "@/lib/runelink-session";
import {
  bindStoreToActiveAccount,
  bindStoreToSocket,
  sameResource,
} from "@/lib/runelink-store-utils";

type VoiceChannelKey = ResourceKey<VoiceChannelId>;

export type CallsState = {
  // As their hosts last said. Those of channels without a call may be missing.
  callByVoiceChannelKey: Partial<Record<VoiceChannelKey, ChannelCall>>;
  // Of the calls that were last loaded from each host, including those that
  // weren't listed because no one was in them
  revisionByHost: Partial<Record<Host, number>>;
  // The servers whose calls were requested since the socket opened
  requestedServerRefs: readonly ServerRef[];
  // The hosts that voice channels can be created on
  availableHosts: readonly Host[];
};

const initialState: CallsState = {
  callByVoiceChannelKey: {},
  revisionByHost: {},
  requestedServerRefs: [],
  availableHosts: [],
};

const NO_PARTICIPANTS: readonly CallParticipant[] = [];

export const callsAtom = stateAtom(initialState);

/** Everyone in a voice channel's call, in the order they joined. */
export function selectCallParticipants(
  state: CallsState,
  voiceChannelRef: VoiceChannelRef
): readonly CallParticipant[] {
  const key = resourceKey(voiceChannelRef);
  return (
    state.callByVoiceChannelKey[key]?.call?.participants ?? NO_PARTICIPANTS
  );
}

/** Applies who is in a call, unless a newer update came first. */
export function applyCall(channelCall: ChannelCall): void {
  const { voice_channel_ref: voiceChannelRef, revision } = channelCall;
  const key = resourceKey(voiceChannelRef);
  const { callByVoiceChannelKey, revisionByHost } = getState(callsAtom);
  const knownRevision = Math.max(
    callByVoiceChannelKey[key]?.revision ?? 0,
    revisionByHost[voiceChannelRef.host] ?? 0
  );
  if (knownRevision >= revision) return;
  setState(callsAtom, (state) => ({
    callByVoiceChannelKey: {
      ...state.callByVoiceChannelKey,
      [key]: channelCall,
    },
  }));
}

/** Loads the calls of a host again, since updates may have been missed. */
export function markCallsStale(host: Host): void {
  setState(callsAtom, (state) => ({
    requestedServerRefs: state.requestedServerRefs.filter(
      (serverRef) => serverRef.host !== host
    ),
  }));
}

/** Forgets a server that is gone, whose calls load again if it is back. */
export function removeServerCalls(
  serverRef: ServerRef,
  keys: readonly VoiceChannelKey[]
): void {
  removeCalls(keys);
  setState(callsAtom, (state) => ({
    requestedServerRefs: state.requestedServerRefs.filter(
      (requested) => !sameResource(requested, serverRef)
    ),
  }));
}

/** Forgets the calls of voice channels that are gone. */
export function removeCalls(keys: readonly VoiceChannelKey[]): void {
  setState(callsAtom, (state) => ({
    callByVoiceChannelKey: omitRecordKeys(state.callByVoiceChannelKey, keys),
  }));
}

// Replaces what is known of a host's calls, except for newer updates
function applyHostCalls(
  host: Host,
  { is_available: isAvailable, revision, calls }: HostCalls
): void {
  setState(callsAtom, (state) => {
    if ((state.revisionByHost[host] ?? 0) >= revision) return {};
    return {
      callByVoiceChannelKey: {
        ...Object.fromEntries(
          calls.map((call) => [resourceKey(call.voice_channel_ref), call])
        ),
        ...Object.fromEntries(
          Object.entries(state.callByVoiceChannelKey).filter(
            ([, call]) =>
              call !== undefined &&
              (call.voice_channel_ref.host !== host || call.revision > revision)
          )
        ),
      },
      revisionByHost: { ...state.revisionByHost, [host]: revision },
      availableHosts: [
        ...state.availableHosts.filter((other) => other !== host),
        ...(isAvailable ? [host] : []),
      ],
    };
  });
}

/** Loads the calls on a host, in these servers and the account's others. */
export const loadCalls = Effect.fn("Calls.load")(function* (
  host: Host,
  serverRefs: readonly ServerRef[]
) {
  setState(callsAtom, (state) => ({
    requestedServerRefs: [...state.requestedServerRefs, ...serverRefs],
  }));
  const account = authAtom.pipe(getState, getActiveAccount);
  const { data } = yield* request({
    type: "calls_get_all",
    data: { target_host: host },
  });
  if (sameUserRef(account, authAtom.pipe(getState, getActiveAccount))) {
    applyHostCalls(host, data);
  }
});

bindStoreToSocket(() => {
  setState(callsAtom, { requestedServerRefs: [] });
});
bindStoreToActiveAccount(() => {
  setState(callsAtom, initialState);
});
