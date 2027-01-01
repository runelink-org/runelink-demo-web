import { resourceKey, voiceChannelRefOf } from "@runelink/sdk";
import type {
  CallParticipantId,
  CallReply,
  CallRequest,
  UserRef,
  VoiceChannelRef,
} from "@runelink/sdk";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equivalence from "effect/Equivalence";
import * as Exit from "effect/Exit";
import type * as Fiber from "effect/Fiber";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Atom from "effect/reactivity/Atom";
import { toast } from "sonner";
import { sameUserRef } from "@/lib/account-storage";
import {
  appAtomRegistry,
  getState,
  stateAtom,
  waitForAtom,
} from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import {
  CallMediaError,
  microphoneLost,
  openCallMedia,
  openMicrophone,
} from "@/lib/call-media";
import type { CallMedia, MicrophoneError } from "@/lib/call-media";
import {
  applyCall,
  callsAtom,
  selectCallParticipants,
} from "@/lib/calls-store";
import { requestFailureMessage } from "@/lib/request-failure";
import { request } from "@/lib/runelink-session";
import type { RequestFailure } from "@/lib/runelink-session";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";
import type { VoiceServerChannel } from "@/lib/runelink-store-utils";
import { runFork } from "@/lib/runtime";

const RETRY_INITIAL_DELAY_MS = 500;
const RETRY_MAX_DELAY_MS = 10_000;
const LEAVE_TIMEOUT_MS = 5000;
const NEGOTIATE_RETRY_DELAY_MS = 2000;
// After how long losing a connection is no reason to wait for the next
const STABLE_AFTER = Duration.seconds(10);

const retryDelay = (failures: number): number =>
  Math.min(RETRY_INITIAL_DELAY_MS * 2 ** failures, RETRY_MAX_DELAY_MS);

/** The call that the user is in from this client. */
export type ActiveCall = {
  channel: VoiceServerChannel;
  // This client's place in the call, once it has one
  participantId: CallParticipantId | null;
  status: "joining" | "connected" | "reconnecting";
  isMuted: boolean;
};

/** What the media connection of a call is waiting for, if anything. */
export function callStatusLabel(call: ActiveCall): string | null {
  switch (call.status) {
    case "joining": {
      return "Joining...";
    }
    case "reconnecting": {
      return "Reconnecting...";
    }
    case "connected": {
      return null;
    }
  }
}

/** The user can't be in the call, or no longer. */
class CallEndedError extends Schema.TaggedError<CallEndedError>()(
  "CallEndedError",
  { reason: Schema.String }
) {
  override get message(): string {
    return this.reason;
  }
}

type CallFailure =
  CallEndedError | CallMediaError | MicrophoneError | RequestFailure;

// Whether joining again wouldn't help
function isFinal({ _tag }: CallFailure): boolean {
  return (
    _tag === "CallEndedError" ||
    _tag === "MicrophoneError" ||
    _tag === "RunelinkNotFoundError" ||
    _tag === "RunelinkAuthError" ||
    _tag === "RunelinkConflictError" ||
    _tag === "RunelinkIncompatibleHostError" ||
    _tag === "RunelinkInvalidRequestError" ||
    _tag === "RunelinkUnsupportedCapabilityError"
  );
}

function failureReason(error: CallFailure): string {
  if (error._tag === "RunelinkNotFoundError") {
    return "It was deleted, or you can't access it anymore.";
  }
  return error._tag === "CallEndedError" ||
    error._tag === "CallMediaError" ||
    error._tag === "MicrophoneError"
    ? error.message
    : requestFailureMessage(error);
}

export const activeCallAtom = stateAtom<ActiveCall | null>(null);

const sameIds = Arr.makeEquivalence(Equivalence.String);

let running: Fiber.Fiber<void> | undefined;

// Whose call it is, and where
type CallTarget = {
  account: UserRef | null;
  voiceChannelRef: VoiceChannelRef;
};

type JoinedReply = Extract<CallReply, { type: "joined" }>;

function updateActiveCall(patch: Partial<ActiveCall>): void {
  appAtomRegistry.update(
    activeCallAtom,
    (call) => call && { ...call, ...patch }
  );
}

const isActiveAccount = (account: UserRef | null): boolean =>
  sameUserRef(account, authAtom.pipe(getState, getActiveAccount));

const requestCall = Effect.fn("ActiveCall.request")(function* <
  Type extends CallReply["type"],
>(
  { account, voiceChannelRef }: CallTarget,
  callRequest: CallRequest,
  replyType: Type
) {
  // Requests are sent as whoever is logged in, whom this call is none of the
  // business of after switching accounts
  if (!isActiveAccount(account)) {
    return yield* new CallEndedError({ reason: "You switched accounts." });
  }
  const reply = yield* request({
    type: "calls",
    data: { voice_channel_ref: voiceChannelRef, call_request: callRequest },
  });
  if (!isReply(reply.data, replyType)) {
    return yield* new CallMediaError({
      reason: "The call's host sent an unexpected reply",
    });
  }
  return reply.data;
});

function isReply<Type extends CallReply["type"]>(
  reply: CallReply,
  type: Type
): reply is Extract<CallReply, { type: Type }> {
  return reply.type === type;
}

// Whether a host couldn't be reached. The media connection doesn't depend on
// that.
function isUnreachable(
  error: RequestFailure | CallMediaError | CallEndedError
): boolean {
  return (
    error._tag === "RunelinkConnectionError" ||
    error._tag === "RunelinkDisconnectedError" ||
    error._tag === "NotConnectedError" ||
    error._tag === "SessionChangedError" ||
    // Such as when the user's host can't reach the call's
    error._tag === "RunelinkInternalError"
  );
}

// Waits until the IDs of everyone else's streams aren't these
const waitForOtherStreams = (
  voiceChannelRef: VoiceChannelRef,
  participantId: CallParticipantId,
  previous: readonly string[] | null
) =>
  waitForAtom(callsAtom, (state) => {
    const streamIds = selectCallParticipants(state, voiceChannelRef)
      .filter(({ id }) => id !== participantId)
      .flatMap(({ streams }) => streams.map(({ id }) => id));
    return previous !== null && sameIds(streamIds, previous)
      ? undefined
      : Effect.succeed(streamIds);
  });

// Offers to receive everyone else's audio, again each time that changes
const negotiate = Effect.fn("ActiveCall.negotiate")(function* (
  target: CallTarget,
  { participant_id, join_token }: JoinedReply,
  media: CallMedia
) {
  let offered: readonly string[] | null = null;
  while (true) {
    const streamIds: readonly string[] = yield* waitForOtherStreams(
      target.voiceChannelRef,
      participant_id,
      offered
    );
    const isFirst = offered === null;
    offered = streamIds;
    const { offer, receive } = yield* media.offer(streamIds);
    const { answer } = yield* requestCall(
      target,
      {
        type: "negotiate",
        participant_id,
        ...(isFirst && { join_token }),
        offer,
        receive,
      },
      "negotiated"
    ).pipe(
      Effect.retry({
        // A token can only be used once
        while: (error) => !isFirst && isUnreachable(error),
        schedule: Schedule.spaced(NEGOTIATE_RETRY_DELAY_MS),
      })
    );
    yield* media.accept(answer);
  }
});

// Fails once the host moved the call to another SFU or dropped this client
const removedByHost = (
  { voiceChannelRef }: CallTarget,
  { call, participant_id, sfu_id }: JoinedReply
) =>
  Effect.suspend(() => {
    let wasListed = false;
    return waitForAtom(callsAtom, (state) => {
      const known = state.callByVoiceChannelKey[resourceKey(voiceChannelRef)];
      const isListed = selectCallParticipants(state, voiceChannelRef).some(
        ({ id }) => id === participant_id
      );
      const isReplaced =
        known?.call != null &&
        known.revision >= call.revision &&
        known.call.sfu_id !== sfu_id;
      if (isReplaced || (wasListed && !isListed)) {
        return Effect.fail(
          new CallMediaError({ reason: "The host ended the media connection" })
        );
      }
      wasListed = isListed;
      return undefined;
    });
  });

// What the host has to be told, or null if it is known already
const mutedToSendAtom = Atom.make((get) => {
  const activeCall = get(activeCallAtom);
  if (activeCall === null) return null;
  const { channel, participantId, isMuted } = activeCall;
  const participant = selectCallParticipants(
    get(callsAtom),
    voiceChannelRefOf(channel)
  ).find(({ id }) => id === participantId);
  return participant === undefined || participant.is_muted === isMuted
    ? null
    : { participant_id: participant.id, is_muted: isMuted };
});

// Tells others whether the user is muted, also once the host is back after it
// couldn't be told
const sendMuted = Effect.fn("ActiveCall.sendMuted")(function* (
  target: CallTarget
) {
  let sent: boolean | null = null;
  let failures = 0;
  while (true) {
    const muted = yield* waitForAtom(mutedToSendAtom, (toSend) =>
      toSend === null ? undefined : Effect.succeed(toSend)
    );
    // It still differs from what the host says
    failures = muted.is_muted === sent ? failures + 1 : 0;
    sent = muted.is_muted;
    yield* Effect.ignore(
      requestCall(target, { type: "set_muted", ...muted }, "muted_set")
    );
    // Quick changes are sent as one
    yield* Effect.sleep(retryDelay(failures));
  }
});

// Stays in a call until interrupted, joining again whenever the media
// connection is lost
const stayInCall = Effect.fn("ActiveCall.stay")(function* (target: CallTarget) {
  let participantId: CallParticipantId | null = null;
  // First, so that it runs last and the microphone doesn't wait for the host
  yield* Effect.addFinalizer(() =>
    Effect.suspend(() =>
      participantId === null
        ? Effect.void
        : requestCall(
            target,
            { type: "leave", participant_id: participantId },
            "left"
          ).pipe(Effect.timeout(LEAVE_TIMEOUT_MS), Effect.ignore)
    )
  );
  let microphone = yield* openMicrophone;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      appAtomRegistry.subscribe(
        activeCallAtom,
        (call) => {
          if (call !== null) microphone.enabled = !call.isMuted;
        },
        { immediate: true }
      )
    ),
    (unsubscribe) => Effect.sync(unsubscribe)
  );
  let failures = 0;
  let mediaScope = yield* Scope.make();
  yield* Effect.addFinalizer(() => Scope.close(mediaScope, Exit.void));

  const connect = Effect.gen(function* () {
    if (microphone.readyState === "ended") {
      // It was unplugged, so another may take its place
      microphone = yield* openMicrophone;
      microphone.enabled = getState(activeCallAtom)?.isMuted === false;
    }
    const joined = yield* requestCall(
      target,
      {
        type: "join",
        ...(participantId !== null && { participant_id: participantId }),
        is_muted: getState(activeCallAtom)?.isMuted ?? false,
      },
      "joined"
    );
    participantId = joined.participant_id;
    applyCall(joined.call);
    updateActiveCall({ participantId });
    // Not before joining again, or the host could give up this client's place
    yield* Scope.close(mediaScope, Exit.void);
    mediaScope = yield* Scope.make();
    const media = yield* openCallMedia(microphone).pipe(
      Scope.provide(mediaScope)
    );
    return yield* Effect.raceAllFirst([
      negotiate(target, joined, media),
      removedByHost(target, joined),
      microphoneLost(microphone),
      media.lost(() => {
        updateActiveCall({ status: "connected" });
      }),
    ]);
  });

  while (true) {
    const [duration, error] = yield* connect.pipe(Effect.flip, Effect.timed);
    if (isFinal(error) || getState(activeCallAtom)?.status === "joining") {
      return yield* new CallEndedError({ reason: failureReason(error) });
    }
    updateActiveCall({ status: "reconnecting" });
    if (Duration.isGreaterThan(duration, STABLE_AFTER)) failures = 0;
    if (failures > 0) yield* Effect.sleep(retryDelay(failures - 1));
    failures += 1;
  }
});

/** Joins a voice channel's call, leaving the one the user is in. */
export function joinCall(channel: VoiceServerChannel): void {
  const isMuted = getState(activeCallAtom)?.isMuted ?? false;
  leaveCall();
  appAtomRegistry.set(activeCallAtom, {
    channel,
    participantId: null,
    status: "joining",
    isMuted,
  });
  const target = {
    account: authAtom.pipe(getState, getActiveAccount),
    voiceChannelRef: voiceChannelRefOf(channel),
  };
  running = runFork(
    Effect.raceFirst(stayInCall(target), sendMuted(target)).pipe(
      Effect.scoped,
      Effect.catch((error) =>
        Effect.sync(() => {
          const isJoining = getState(activeCallAtom)?.status === "joining";
          appAtomRegistry.set(activeCallAtom, null);
          // They switched accounts, which is why it ended
          if (!isActiveAccount(target.account)) return;
          toast.error(
            isJoining
              ? `Couldn't join ${channel.title}`
              : `You're no longer in ${channel.title}`,
            { description: error.message }
          );
        })
      )
    )
  );
}

export function leaveCall(): void {
  running?.interruptUnsafe();
  running = undefined;
  appAtomRegistry.set(activeCallAtom, null);
}

export function toggleMuted(): void {
  updateActiveCall({ isMuted: !(getState(activeCallAtom)?.isMuted ?? false) });
}

bindStoreToActiveAccount(leaveCall);
