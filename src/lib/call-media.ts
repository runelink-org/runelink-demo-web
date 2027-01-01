import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

// How long a connection may take to open
const CONNECT_TIMEOUT_MS = 15_000;
// How long one may be interrupted. Browsers wait for longer before giving up.
const INTERRUPTION_TIMEOUT_MS = 4000;

/** The media connection failed, so the call has to be joined again. */
export class CallMediaError extends Schema.TaggedError<CallMediaError>()(
  "CallMediaError",
  { reason: Schema.String }
) {
  override get message(): string {
    return this.reason;
  }
}

/** The browser gave no microphone. */
export class MicrophoneError extends Schema.TaggedError<MicrophoneError>()(
  "MicrophoneError",
  { reason: Schema.String }
) {
  override get message(): string {
    return this.reason;
  }
}

function microphoneErrorReason(error: unknown): string {
  const name = error instanceof DOMException ? error.name : null;
  if (name === "NotAllowedError") {
    return "Allow this site to use your microphone, then try again.";
  }
  if (name === "NotFoundError") return "No microphone was found.";
  return "Your microphone couldn't be used.";
}

/** Uses the microphone until the scope closes. */
export const openMicrophone: Effect.Effect<
  MediaStreamTrack,
  MicrophoneError,
  Scope.Scope
> = Effect.acquireRelease(
  Effect.gen(function* () {
    // Browsers only have these on secure pages
    if (!("mediaDevices" in navigator)) {
      return yield* new MicrophoneError({
        reason: "Browsers only allow calls on pages opened with HTTPS.",
      });
    }
    const stream = yield* Effect.tryPromise({
      try: () => navigator.mediaDevices.getUserMedia({ audio: true }),
      catch: (error) =>
        new MicrophoneError({ reason: microphoneErrorReason(error) }),
    });
    return stream.getAudioTracks()[0];
  }),
  (track) =>
    Effect.sync(() => {
      track.stop();
    })
);

/** Fails once the microphone is gone, such as when it was unplugged. */
export const microphoneLost = (
  microphone: MediaStreamTrack
): Effect.Effect<never, CallMediaError> =>
  Effect.callback((resume) => {
    const handleEnded = () => {
      resume(
        Effect.fail(
          new CallMediaError({ reason: "Your microphone was disconnected." })
        )
      );
    };
    // Tracks only say so once, which may have been before
    if (microphone.readyState === "ended") handleEnded();
    microphone.addEventListener("ended", handleEnded);
    return Effect.sync(() => {
      microphone.removeEventListener("ended", handleEnded);
    });
  });

type Receiver = {
  transceiver: RTCRtpTransceiver;
  audio: HTMLAudioElement;
  // The stream it receives, or null until another takes its place
  streamId: string | null;
};

export type CallMedia = {
  /** Makes an offer to receive exactly these streams. */
  readonly offer: (
    streamIds: readonly string[]
  ) => Effect.Effect<
    { offer: string; receive: Record<string, string> },
    CallMediaError
  >;
  readonly accept: (answer: string) => Effect.Effect<void, CallMediaError>;
  /** Fails once the connection is lost, or doesn't open. */
  readonly lost: (
    onConnected: () => void
  ) => Effect.Effect<never, CallMediaError>;
};

const attempt = <A>(reason: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    // The browser's own error could quote the SDP, which has a password
    catch: () => new CallMediaError({ reason }),
  });

function makeCallMedia(peer: RTCPeerConnection): CallMedia {
  const receivers: Receiver[] = [];

  function receive(streamId: string): void {
    const free = receivers.find((receiver) => receiver.streamId === null);
    if (free) {
      free.streamId = streamId;
      free.transceiver.direction = "recvonly";
      return;
    }
    const transceiver = peer.addTransceiver("audio", { direction: "recvonly" });
    const audio = new Audio();
    audio.srcObject = new MediaStream([transceiver.receiver.track]);
    // Joining was a click, so browsers let it play
    audio.autoplay = true;
    receivers.push({ transceiver, audio, streamId });
  }

  function setReceived(streamIds: readonly string[]): void {
    for (const receiver of receivers) {
      if (
        receiver.streamId !== null &&
        !streamIds.includes(receiver.streamId)
      ) {
        receiver.streamId = null;
        receiver.transceiver.direction = "inactive";
      }
    }
    const received = new Set(receivers.map(({ streamId }) => streamId));
    for (const streamId of streamIds) {
      if (!received.has(streamId)) receive(streamId);
    }
  }

  return {
    offer: (streamIds) =>
      Effect.map(
        attempt("Couldn't offer a media connection", () => {
          setReceived(streamIds);
          return peer.setLocalDescription();
        }),
        () => ({
          offer: peer.localDescription?.sdp ?? "",
          receive: Object.fromEntries(
            receivers.flatMap(({ transceiver, streamId }) =>
              transceiver.mid !== null && streamId !== null
                ? [[transceiver.mid, streamId]]
                : []
            )
          ),
        })
      ),
    accept: (answer) =>
      attempt("Couldn't use the answer of the call's host", () =>
        peer.setRemoteDescription({ type: "answer", sdp: answer })
      ),
    lost: (onConnected) =>
      Effect.callback((resume) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const fail = (reason: string) => {
          resume(Effect.fail(new CallMediaError({ reason })));
        };
        const failAfter = (delayMs: number, reason: string) => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            fail(reason);
          }, delayMs);
        };
        const handleChange = () => {
          switch (peer.connectionState) {
            case "connected": {
              clearTimeout(timer);
              onConnected();
              break;
            }
            case "disconnected": {
              failAfter(
                INTERRUPTION_TIMEOUT_MS,
                "The media connection was lost"
              );
              break;
            }
            case "failed": {
              fail("The media connection failed");
              break;
            }
            case "new":
            case "connecting":
            case "closed": {
              break;
            }
          }
        };
        failAfter(CONNECT_TIMEOUT_MS, "The media connection didn't open");
        peer.addEventListener("connectionstatechange", handleChange);
        return Effect.sync(() => {
          clearTimeout(timer);
          peer.removeEventListener("connectionstatechange", handleChange);
        });
      }),
  };
}

/** Opens a media connection that sends the microphone's audio and plays what
 * it receives, until the scope closes. */
export const openCallMedia = (
  microphone: MediaStreamTrack
): Effect.Effect<CallMedia, CallMediaError, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.try({
      try: () => {
        const peer = new RTCPeerConnection();
        peer.addTransceiver(microphone, { direction: "sendonly" });
        return peer;
      },
      catch: () =>
        new CallMediaError({ reason: "Your browser doesn't allow calls." }),
    }),
    (peer) =>
      Effect.sync(() => {
        // Also ends the tracks that are playing
        peer.close();
      })
  ).pipe(Effect.map(makeCallMedia));
