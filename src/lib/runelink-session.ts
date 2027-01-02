import * as Clock from "effect/Clock";
import {
  RunelinkConnection,
  RunelinkIncompatibleHostError,
  RunelinkProtocolError,
} from "@runelink/sdk";
import type {
  CapabilityIssue,
  Host,
  ReplyFor,
  RunelinkConnectionIssue,
  RunelinkRequestFailure,
  UserRef,
  WsRequest,
  WsUpdate,
} from "@runelink/sdk";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as Socket from "effect/socket/Socket";
import type * as Atom from "effect/reactivity/Atom";
import {
  appAtomRegistry,
  getState,
  setState,
  stateAtom,
} from "@/lib/atom-registry";
import { checkAccountDeleted } from "@/lib/account-deletion";
import {
  accountStorageKey,
  normalizeAccountInput,
  sameUserRef,
} from "@/lib/account-storage";
import type { StoredAccountAuth } from "@/lib/account-storage";
import {
  authAtom,
  clearAccountAuth,
  followStoredAuth,
  getActiveAccount,
  getActiveAccountAuth,
  isSavedAccount,
  persistAuthenticatedAccount,
  selectAccount,
  storeAccountToken,
  storeHasLoginMethod,
} from "@/lib/auth-store";
import type { HostTransportError } from "@/lib/host-transport";
import {
  getKnownHostTransport,
  HostUnreachableError,
  resolveHostTransport,
} from "@/lib/host-transport";

type AccountConnectionStatus =
  | "disconnected"
  | "connecting"
  | "reconnecting"
  | "unauthenticated"
  | "authenticating"
  | "connected";

type ConnectionState = {
  status: AccountConnectionStatus;
  lastError: string | null;
  connectedAccount: UserRef | null;
  capabilityIssues: readonly CapabilityIssue[];
  incompatibleHost: string | null;
};

export const connectionAtom = stateAtom<ConnectionState>({
  status: "disconnected",
  lastError: null,
  connectedAccount: null,
  capabilityIssues: [],
  incompatibleHost: null,
});

// No account is connected, so the request was not sent
export class NotConnectedError extends Schema.TaggedError<NotConnectedError>()(
  "NotConnectedError",
  {}
) {
  override get message(): string {
    return "RuneLink connection is not available";
  }
}

// The session changed, such as by switching accounts, before the request
// finished
export class SessionChangedError extends Schema.TaggedError<SessionChangedError>()(
  "SessionChangedError",
  {}
) {
  override get message(): string {
    return "RuneLink connection changed before the request finished";
  }
}

// A newer connection attempt or a cancelled login replaced this attempt
class ConnectionCancelledError extends Schema.TaggedError<ConnectionCancelledError>()(
  "ConnectionCancelledError",
  {}
) {
  override get message(): string {
    return "The connection attempt was cancelled.";
  }
}

// An account name or host that cannot be used to sign in
class InvalidAccountError extends Schema.TaggedError<InvalidAccountError>()(
  "InvalidAccountError",
  { message: Schema.String }
) {}

export type RequestFailure =
  RunelinkRequestFailure | NotConnectedError | SessionChangedError;
// An effect that requests through the session, such as a user action
export type RequestEffect<A> = Effect.Effect<
  A,
  RequestFailure,
  RunelinkSession
>;
export type AuthFailure =
  | RunelinkRequestFailure
  | HostUnreachableError
  | HostTransportError
  | ConnectionCancelledError
  | InvalidAccountError;

type AccountCredentials = {
  host: string;
  name: string;
  password: string;
};

type Connection = RunelinkConnection.RunelinkConnection["Service"];

export class RunelinkSession extends Context.Service<
  RunelinkSession,
  {
    // Waits for the active account's connection, then sends the request.
    readonly request: <Request extends WsRequest>(
      request: Request
    ) => Effect.Effect<ReplyFor<Request["type"]>, RequestFailure>;
    readonly login: (
      credentials: AccountCredentials
    ) => Effect.Effect<void, AuthFailure>;
    readonly signup: (
      credentials: AccountCredentials
    ) => Effect.Effect<void, AuthFailure>;
    // Switches to an account that the active account manages, with its saved
    // session if the host still accepts it, or else a new one.
    readonly logInLinkedAccount: (
      userRef: UserRef
    ) => Effect.Effect<void, RequestFailure>;
    // Cancels a login or signup that is still connecting.
    readonly cancelPendingAuthentication: Effect.Effect<void>;
  }
>()("runelink-demo/RunelinkSession") {}

export function request<Request extends WsRequest>(
  message: Request
): Effect.Effect<ReplyFor<Request["type"]>, RequestFailure, RunelinkSession> {
  return Effect.flatMap(RunelinkSession, (session) => session.request(message));
}

export const login = (credentials: AccountCredentials) =>
  Effect.flatMap(RunelinkSession, (session) => session.login(credentials));

export const signup = (credentials: AccountCredentials) =>
  Effect.flatMap(RunelinkSession, (session) => session.signup(credentials));

export const logInLinkedAccount = (userRef: UserRef) =>
  Effect.flatMap(RunelinkSession, (session) =>
    session.logInLinkedAccount(userRef)
  );

export const cancelPendingAuthentication = Effect.flatMap(
  RunelinkSession,
  (session) => session.cancelPendingAuthentication
);

// Names sessions that this client starts, for the user
const SESSION_NAME = "Web client";
const AUTH_REQUEST_TIMEOUT_MS = 10_000;
// After this long in the background (e.g. sleep), the socket may look open
// while no longer delivering messages, so it is checked on return. Hosts close
// sockets that were silent this long, such as a suspended phone's.
const RESUME_CHECK_AFTER_MS = 10_000;
const RESUME_CHECK_TIMEOUT_MS = 3000;
const AUTH_RETRY_INITIAL_DELAY_MS = 1000;
const AUTH_RETRY_MAX_DELAY_MS = 30_000;
const REQUEST_RECONNECT_TIMEOUT_MS = 30_000;

function setConnectionState(patch: Partial<ConnectionState>): void {
  setState(connectionAtom, patch);
}

function getConnectedAccount(): UserRef | null {
  return getState(connectionAtom).connectedAccount;
}

function connectionMatches(userRef: UserRef | null): boolean {
  return sameUserRef(getConnectedAccount(), userRef);
}

// Waits until `select` returns an effect for the atom's state, then runs it
function waitForAtom<S, A, E>(
  atom: Atom.Atom<S>,
  select: (state: S) => Effect.Effect<A, E> | undefined
): Effect.Effect<A, E> {
  return Effect.callback<A, E>((resume) => {
    const initial = select(getState(atom));
    if (initial) {
      resume(initial);
      return undefined;
    }
    const unsubscribe = appAtomRegistry.subscribe(atom, (state) => {
      const result = select(state);
      if (!result) return;
      unsubscribe();
      resume(result);
    });
    return Effect.sync(unsubscribe);
  });
}

// Fails once the active account changes or loses its stored session, such
// as by logging out. Token refreshes keep the session.
const sessionEnd = (account: UserRef) =>
  waitForAtom(
    authAtom,
    (state): Effect.Effect<never, RequestFailure> | undefined => {
      if (!sameUserRef(getActiveAccount(state), account)) {
        return Effect.fail(new SessionChangedError());
      }
      if (!getActiveAccountAuth(state)) {
        return Effect.fail(new NotConnectedError());
      }

      return undefined;
    }
  );

function getAuthSnapshot() {
  const state = getState(authAtom);
  return {
    activeAccount: getActiveAccount(state),
    activeAuth: getActiveAccountAuth(state),
    authError: state.authError,
  };
}

// Whether `auth` is still the active session. Syncs can outlive a logout or
// account switch (e.g. while waiting out a host outage), and must not restore
// the old session when they resume.
function isActiveSession(userRef: UserRef, auth: StoredAccountAuth): boolean {
  const { activeAccount, activeAuth } = getAuthSnapshot();
  return (
    sameUserRef(activeAccount, userRef) &&
    activeAuth?.refresh_token === auth.refresh_token
  );
}

function getActiveSessionKey(): string | null {
  const { activeAccount, activeAuth } = getAuthSnapshot();
  if (!activeAccount) {
    return null;
  }

  return JSON.stringify({
    user: activeAccount,
    auth: activeAuth
      ? {
          refresh_token: activeAuth.refresh_token,
          access_token: activeAuth.access_token ?? null,
          expires_at: activeAuth.expires_at ?? null,
          client_id: activeAuth.client_id ?? null,
          scope: activeAuth.scope ?? null,
        }
      : null,
  });
}

// Fails before anything is sent, e.g. so signup cannot create an account that
// cannot then log in.
const requireCapabilities = Effect.fn("RunelinkSession.requireCapabilities")(
  function* (connection: Connection, host: Host, capabilities: string[]) {
    const capabilityIssues = yield* connection.capabilityIssues;
    const issues = Option.getOrElse(capabilityIssues, () => []).filter(
      (issue) => capabilities.includes(issue.capability)
    );
    if (issues.length > 0) {
      return yield* new RunelinkIncompatibleHostError({
        host,
        reason: issues.map((issue) => issue.message).join("; "),
      });
    }

    return undefined;
  }
);

const authenticateWithAccessToken = Effect.fn(
  "RunelinkSession.authenticateWithAccessToken"
)(function* (connection: Connection, userRef: UserRef, accessToken: string) {
  const reply = yield* connection
    .request({
      type: "auth_token_access",
      data: { access_token: accessToken },
    })
    .pipe(Effect.timeout(AUTH_REQUEST_TIMEOUT_MS));

  if (
    reply.data.type !== "authenticated" ||
    !sameUserRef(reply.data.data.user_ref, userRef)
  ) {
    return yield* new RunelinkProtocolError({
      reason: "Websocket authentication returned an unexpected account",
    });
  }

  return undefined;
});

// Keep the browser randomUUID contract. Effect uuidV4Unsafe uses getRandomValues instead.
// @effect-diagnostics-next-line cryptoRandomUUID:off
const newClientId = () => crypto.randomUUID();

const refreshTokens = Effect.fn("RunelinkSession.refreshTokens")(function* (
  connection: Connection,
  auth: StoredAccountAuth
) {
  const clientId = auth.client_id ?? newClientId();
  const reply = yield* connection
    .request({
      type: "auth_token_refresh",
      data: {
        refresh_token: auth.refresh_token,
        client_id: auth.client_id ?? null,
        scope: auth.scope ?? null,
      },
    })
    .pipe(Effect.timeout(AUTH_REQUEST_TIMEOUT_MS));
  return { tokens: reply.data, clientId };
});

const authenticateWithRefreshToken = Effect.fn(
  "RunelinkSession.authenticateWithRefreshToken"
)(function* (
  connection: Connection,
  userRef: UserRef,
  auth: StoredAccountAuth
) {
  const { tokens, clientId } = yield* refreshTokens(connection, auth);

  if (!isActiveSession(userRef, auth)) {
    return yield* new SessionChangedError();
  }
  storeAccountToken(userRef, tokens, clientId);
  // The host replaces the refresh token, so the session continues with the
  // new one.
  return { ...auth, refresh_token: tokens.refresh_token };
});

// The message of a failure, or of an unexpected error, to show the user
function failureMessage(cause: Cause.Cause<unknown>, fallback: string): string {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : fallback;
}

// An unexpected error in a listener is logged rather than stopping it.
const logDefect = Effect.catchDefect((defect) =>
  Effect.logError("RuneLink listener failed", defect)
);

const normalizeCredentials = (credentials: AccountCredentials) =>
  Effect.try({
    try: () => normalizeAccountInput(credentials),
    catch: (error) =>
      new InvalidAccountError({
        message: error instanceof Error ? error.message : "Invalid account",
      }),
  });

// Fails if a host that was secure before can't be reached securely now
const failUnlessSecure = Effect.fn("RunelinkSession.failUnlessSecure")(
  function* (host: Host) {
    if (yield* resolveHostTransport(host)) return yield* Effect.never;
    // Trying again uses the unencrypted connection that was approved
    return yield* new HostUnreachableError({
      message: `Unable to connect securely to ${host}.`,
    });
  }
);

function* make(
  handleRunelinkUpdate: (update: WsUpdate) => void
): Effect.fn.Return<
  RunelinkSession["Service"],
  never,
  Scope.Scope | Socket.WebSocketConstructor
> {
  const layerScope = yield* Effect.scope;
  const context = yield* Effect.context<Socket.WebSocketConstructor>();
  // Runs effects from browser and atom listeners until the layer closes
  const run = yield* FiberSet.makeRuntime();

  let current:
    { host: Host; connection: Connection; scope: Scope.Closeable } | undefined;
  let currentAuthenticated = false;
  // Cancels the host transport check of the connection being replaced
  let cancelTransport:
    Deferred.Deferred<never, ConnectionCancelledError> | undefined;
  let replaceInProgress = false;
  let explicitAuthenticationInProgress = false;
  let syncing: Deferred.Deferred<undefined> | undefined;
  let syncQueued = false;
  let authRetryAttempt = 0;
  let authRetry: Fiber.Fiber<void> | undefined;
  let hiddenAt: number | null = null;
  // The latest check on returning to the app. Requests wait for it.
  let resumeCheck: Fiber.Fiber<void> | undefined;

  const isCurrent = (connection: Connection) =>
    current?.connection === connection;

  function setUnauthenticatedStatus(status: AccountConnectionStatus): void {
    currentAuthenticated = false;
    setConnectionState({ status, connectedAccount: null });
  }

  function setAuthenticatedStatus(userRef: UserRef): void {
    currentAuthenticated = true;
    authRetryAttempt = 0;
    setConnectionState({
      status: "connected",
      lastError: null,
      connectedAccount: userRef,
    });
  }

  function cancelHostTransport(): void {
    const cancel = cancelTransport;
    cancelTransport = undefined;
    // Fails after the caller continues, like an aborted fetch, so the
    // cancelled attempt cannot resume inside the caller.
    if (cancel) {
      queueMicrotask(() => {
        Deferred.doneUnsafe(cancel, Exit.fail(new ConnectionCancelledError()));
      });
    }
  }

  // Synchronous, as before, so nothing can start between a teardown and the
  // attempt that follows it.
  function teardownConnection(): void {
    cancelHostTransport();
    closeConnection();
  }

  function closeConnection(): void {
    authRetry?.interruptUnsafe();
    authRetry = undefined;
    const previous = current;
    current = undefined;
    currentAuthenticated = false;
    replaceInProgress = false;
    setConnectionState({ capabilityIssues: [], incompatibleHost: null });
    // Closing the scope disconnects the socket and stops its listeners.
    if (previous) run(Scope.close(previous.scope, Exit.void));
  }

  // Starts a sync, or queues one to run after the running sync, and returns
  // the running sync's completion.
  // Uninterruptible until the sync is running, so `syncing` is never set
  // without one.
  const startSync = Effect.suspend(beginSync).pipe(Effect.uninterruptible);
  const triggerSync = Effect.asVoid(startSync);
  // Waits for the running sync, or starts one, without queueing another
  const joinSync = Effect.suspend(() =>
    syncing ? Effect.succeed(syncing) : startSync
  ).pipe(Effect.flatMap(Deferred.await));

  const handleStatus = Effect.fn("RunelinkSession.handleStatus")(function* (
    connection: Connection,
    status: RunelinkConnection.Status
  ) {
    if (!isCurrent(connection)) return;

    if (status === "connected") {
      const capabilityIssues = yield* connection.capabilityIssues;
      setConnectionState({
        capabilityIssues: Option.getOrElse(capabilityIssues, () => []),
      });
      if (currentAuthenticated) {
        const connectedAccount = getConnectedAccount();
        if (connectedAccount) {
          setConnectionState({
            status: "connected",
            lastError: null,
            connectedAccount,
          });
        }
        return;
      }

      setUnauthenticatedStatus("unauthenticated");
      if (!replaceInProgress) yield* triggerSync;
      return;
    }

    setUnauthenticatedStatus(status);
  });

  function handleConnectionIssue(
    connection: Connection,
    error: RunelinkConnectionIssue
  ): void {
    if (!isCurrent(connection)) return;
    setConnectionState({
      lastError: error.message,
      ...(error._tag === "RunelinkIncompatibleHostError"
        ? { incompatibleHost: error.message }
        : {}),
    });
  }

  function markReplacementFailed(cause: Cause.Cause<unknown>): void {
    replaceInProgress = false;
    setConnectionState({
      status: "disconnected",
      lastError: failureMessage(cause, "Unable to connect"),
      connectedAccount: null,
    });
  }

  const replaceConnection = Effect.fn("RunelinkSession.replaceConnection")(
    function* (host: Host) {
      // Owns the next host check before closing the old connection, since
      // the requests that closing fails can start another attempt, which
      // then supersedes this one.
      cancelHostTransport();
      const cancel = Deferred.makeUnsafe<never, ConnectionCancelledError>();
      cancelTransport = cancel;
      closeConnection();
      if (cancelTransport !== cancel) {
        return yield* new ConnectionCancelledError();
      }
      replaceInProgress = true;

      // A host that was secure before is dialed right away and checked
      // meanwhile, rather than waiting for the check first
      const isKnownSecure = getKnownHostTransport(host) === true;
      const secure =
        isKnownSecure ||
        (yield* Effect.raceFirst(
          resolveHostTransport(host),
          Deferred.await(cancel)
        ).pipe(
          Effect.onError((cause) =>
            Effect.sync(() => {
              if (cancelTransport !== cancel) return;
              cancelTransport = undefined;
              markReplacementFailed(cause);
            })
          )
        ));
      if (cancelTransport !== cancel) {
        return yield* new ConnectionCancelledError();
      }
      cancelTransport = undefined;

      const scope = yield* Scope.fork(layerScope);
      // The scheme resolved above, so the SDK never falls back to ws:// on
      // its own. Browser WebSockets reject redirects during their handshake.
      const connection = yield* RunelinkConnection.make({
        host,
        autoReconnect: true,
        transportSecurity: secure ? "secure-only" : "insecure-only",
      }).pipe(Scope.provide(scope), Effect.provideContext(context));
      current = { host, connection, scope };

      const listen = Effect.forkIn(scope, { startImmediately: true });
      // A new connection starts out disconnected, which would reject waiters,
      // so its status is followed from when it starts connecting.
      yield* connection.statusChanges.pipe(
        Stream.dropWhile((status) => status === "disconnected"),
        Stream.runForEach((status) =>
          handleStatus(connection, status).pipe(logDefect)
        ),
        listen
      );
      yield* connection.errors.pipe(
        Stream.runForEach((error) =>
          Effect.sync(() => {
            handleConnectionIssue(connection, error);
          }).pipe(logDefect)
        ),
        listen
      );
      yield* connection.updates.pipe(
        Stream.runForEach((update) =>
          Effect.gen(function* () {
            if (!isCurrent(connection)) return;
            handleRunelinkUpdate(update);
            // Hosts relay deletions reported by their peers without verifying
            // them, so a deletion update only triggers a check with the
            // user's home host.
            if (
              update.type === "user_deleted" &&
              isSavedAccount(update.data.user_ref)
            ) {
              yield* Effect.forkIn(
                checkAccountDeleted(update.data.user_ref),
                layerScope
              );
            }
          }).pipe(logDefect)
        ),
        listen
      );

      const connect = isKnownSecure
        ? Effect.raceFirst(connection.connect, failUnlessSecure(host))
        : connection.connect;
      yield* connect.pipe(
        Effect.onError((cause) =>
          Effect.sync(() => {
            if (!isCurrent(connection)) return;
            markReplacementFailed(cause);
            // It would keep dialing after a failed check
            run(connection.disconnect);
          })
        )
      );
      if (isCurrent(connection)) replaceInProgress = false;
      return connection;
    }
  );

  const scheduleAuthRetry = Effect.fn("RunelinkSession.scheduleAuthRetry")(
    function* (errorMessage: string) {
      teardownConnection();
      setConnectionState({
        status: "reconnecting",
        lastError: errorMessage,
        connectedAccount: null,
      });

      authRetryAttempt += 1;
      const delayMs = Math.min(
        AUTH_RETRY_INITIAL_DELAY_MS * 2 ** (authRetryAttempt - 1),
        AUTH_RETRY_MAX_DELAY_MS
      );
      authRetry = yield* Effect.sleep(delayMs).pipe(
        Effect.andThen(triggerSync),
        Effect.forkIn(layerScope)
      );
    }
  );

  const authenticateStoredAccount = Effect.fn(
    "RunelinkSession.authenticateStoredAccount"
  )(function* (
    connection: Connection,
    userRef: UserRef,
    auth: StoredAccountAuth
  ) {
    setConnectionState({
      status: "authenticating",
      lastError: null,
      connectedAccount: null,
    });

    // Succeeds with the session, whose refresh token a refresh replaces
    const exit = yield* Effect.exit(
      Effect.gen(function* () {
        // Refresh-token sign-in is the fallback for every stored session.
        yield* requireCapabilities(connection, userRef.host, ["auth.token"]);
        const refresh = authenticateWithRefreshToken(connection, userRef, auth);
        // Token expiry is stored in Unix seconds. Refresh a minute early.
        const now = yield* Clock.currentTimeMillis;
        const nowInSeconds = Math.floor(now / 1000);
        if (
          auth.access_token == null ||
          auth.access_token === "" ||
          (auth.expires_at != null &&
            auth.expires_at !== 0 &&
            auth.expires_at <= nowInSeconds + 60)
        ) {
          return yield* refresh;
        }
        return yield* authenticateWithAccessToken(
          connection,
          userRef,
          auth.access_token
        ).pipe(
          Effect.as(auth),
          // Sending on a replaced connection would reopen it. Refreshing
          // cannot repair an incompatible host either.
          Effect.catchCauseIf(
            (cause) =>
              !Cause.hasInterrupts(cause) &&
              isCurrent(connection) &&
              cause.pipe(Cause.findErrorOption, Option.getOrUndefined)?._tag !==
                "RunelinkIncompatibleHostError",
            () => refresh
          )
        );
      })
    );

    const session = Exit.isSuccess(exit) ? exit.value : auth;
    if (
      !isCurrent(connection) ||
      !isActiveSession(userRef, session) ||
      Exit.hasInterrupts(exit)
    ) {
      return;
    }
    if (Exit.isSuccess(exit)) {
      setAuthenticatedStatus(userRef);
      return;
    }
    // Unexpected errors are retried like transient failures.
    const error = exit.pipe(Exit.findErrorOption, Option.getOrUndefined);
    const errorMessage = failureMessage(
      exit.cause,
      "Unable to authenticate websocket"
    );

    if (error?._tag === "RunelinkIncompatibleHostError") {
      // Retrying cannot help until the host is updated, so keep the stored
      // session and wait for the next explicit sync.
      setConnectionState({
        status: "disconnected",
        lastError: errorMessage,
        connectedAccount: null,
        incompatibleHost: errorMessage,
      });
      run(connection.disconnect);
      return;
    }

    // The host rejects an unknown, expired, or revoked refresh token with
    // these. Anything else (dropped or half-open sockets, timeouts, host
    // restarts, internal errors) is transient, so the stored refresh token is
    // kept and tried again on a fresh socket.
    if (
      error?._tag !== "RunelinkAuthError" &&
      error?._tag !== "RunelinkNotFoundError"
    ) {
      yield* scheduleAuthRetry(errorMessage);
      return;
    }

    clearAccountAuth(userRef, "Your session expired. Log in again.");
    run(connection.disconnect);
    // The session may have been rejected because the user was deleted while
    // this browser was offline.
    yield* Effect.forkIn(checkAccountDeleted(userRef), layerScope);
    setConnectionState({
      status: "disconnected",
      lastError: errorMessage,
      connectedAccount: null,
    });
  });

  const syncConnectionToActiveAccount: Effect.Effect<void> = Effect.gen(
    function* () {
      // Background syncs don't replace the connection of a login or signup
      // in progress.
      if (explicitAuthenticationInProgress) return;
      const { activeAccount, activeAuth, authError } = getAuthSnapshot();

      if (!activeAccount || !activeAuth) {
        teardownConnection();
        setConnectionState({
          status: "disconnected",
          lastError: authError,
          connectedAccount: null,
        });
        return;
      }

      const { status } = getState(connectionAtom);
      const reusable =
        current?.host === activeAccount.host &&
        !(currentAuthenticated && !connectionMatches(activeAccount)) &&
        (status === "connected" || status === "unauthenticated")
          ? current.connection
          : undefined;
      const socket = reusable
        ? Option.some(reusable)
        : yield* replaceConnection(activeAccount.host).pipe(
            Effect.asSome,
            // Failures are reflected in the connection state.
            Effect.catch((error) =>
              error._tag === "HostUnreachableError" &&
              isActiveSession(activeAccount, activeAuth) &&
              !explicitAuthenticationInProgress
                ? scheduleAuthRetry(error.message).pipe(
                    Effect.as(Option.none())
                  )
                : Effect.succeedNone
            )
          );
      if (Option.isNone(socket) || !isCurrent(socket.value)) return;

      if (connectionMatches(activeAccount) && currentAuthenticated) {
        if (status !== "connected") {
          setAuthenticatedStatus(activeAccount);
        }
        return;
      }

      yield* authenticateStoredAccount(socket.value, activeAccount, activeAuth);
    }
  ).pipe(Effect.withSpan("RunelinkSession.sync"));

  function beginSync(): Effect.Effect<Deferred.Deferred<undefined>> {
    if (syncing) {
      syncQueued = true;
      return Effect.succeed(syncing);
    }
    const done = Deferred.makeUnsafe<undefined>();
    syncing = done;
    return syncConnectionToActiveAccount.pipe(
      // Failures are reflected in the connection state, and unexpected
      // errors must not stop the queued sync.
      Effect.catchDefect((defect) =>
        Effect.logError("RuneLink sync failed", defect)
      ),
      Effect.ensuring(
        Effect.suspend(() => {
          syncing = undefined;
          // The queued sync starts before waiters resume, as it did before.
          const next = syncQueued ? triggerSync : Effect.void;
          syncQueued = false;
          return next.pipe(
            Effect.ensuring(
              Effect.sync(() =>
                Deferred.doneUnsafe(done, Exit.succeed(undefined))
              )
            )
          );
        })
      ),
      // Runs until it first waits before returning, as the old sync did, so
      // its first steps cannot undo work started right after
      Effect.forkIn(layerScope, { startImmediately: true }),
      Effect.as(done)
    );
  }

  // Waits until the account is connected, or fails once disconnected. A
  // connection that reports another account, such as during a switch, is
  // waited out.
  const waitForConnectedAccount = (account: UserRef) =>
    waitForAtom(connectionAtom, (state) => {
      if (
        current &&
        state.status === "connected" &&
        sameUserRef(state.connectedAccount, account)
      ) {
        return Effect.succeed(current.connection);
      }
      if (state.status === "disconnected") {
        return Effect.fail(new NotConnectedError());
      }

      return undefined;
    });

  const sendRequest = Effect.fn("RunelinkSession.request")(function* <
    Request extends WsRequest,
  >(
    message: Request
  ): Effect.fn.Return<ReplyFor<Request["type"]>, RequestFailure> {
    const { activeAccount: account, activeAuth } = getAuthSnapshot();
    if (!account || !activeAuth) return yield* new NotConnectedError();

    // A request sent on a dead socket would fail once the check replaces it
    if (resumeCheck) yield* Fiber.await(resumeCheck);
    const connection =
      connectionMatches(account) && current
        ? current.connection
        : yield* Effect.raceFirst(
            Effect.andThen(joinSync, waitForConnectedAccount(account)),
            sessionEnd(account)
          ).pipe(
            Effect.timeoutOrElse({
              duration: REQUEST_RECONNECT_TIMEOUT_MS,
              orElse: () => Effect.fail(new NotConnectedError()),
            })
          );
    // The connection was replaced since it connected
    if (!isCurrent(connection)) return yield* new SessionChangedError();
    // A dropped socket fails the request rather than reconnecting, since the
    // session reconnects and authenticates.
    return yield* connection.request(message, { connect: false });
  });

  // Signs in to an account the user entered, replacing the active connection
  function passwordAuth(isSignup: boolean) {
    const fallbackError = isSignup
      ? "Unable to create account"
      : "Unable to log in";
    return Effect.fn(
      isSignup ? "RunelinkSession.signup" : "RunelinkSession.login"
    )(function* (credentials: AccountCredentials) {
      const userRef = yield* normalizeCredentials(credentials);
      const { password } = credentials;
      const clientId = newClientId();
      const tokenResponse = yield* Effect.gen(function* () {
        explicitAuthenticationInProgress = true;
        setConnectionState({
          status: "connecting",
          lastError: null,
          connectedAccount: null,
        });
        const connection = yield* replaceConnection(userRef.host);
        setConnectionState({
          status: "authenticating",
          lastError: null,
          connectedAccount: null,
        });

        yield* requireCapabilities(
          connection,
          userRef.host,
          isSignup ? ["auth.signup", "auth.token"] : ["auth.token"]
        );
        if (isSignup) {
          yield* connection.request({
            type: "auth_signup",
            data: { name: userRef.name, password },
          });
        }
        const reply = yield* connection.request({
          type: "auth_token_password",
          data: {
            username: userRef.name,
            password,
            client_id: clientId,
            scope: "openid",
            session_name: SESSION_NAME,
          },
        });
        explicitAuthenticationInProgress = false;
        setAuthenticatedStatus(userRef);
        return reply.data;
      }).pipe(
        // Return to the saved account's session
        Effect.onError((cause) =>
          Effect.gen(function* () {
            explicitAuthenticationInProgress = false;
            teardownConnection();
            setConnectionState({
              status: "disconnected",
              lastError: failureMessage(cause, fallbackError),
              connectedAccount: null,
            });
            yield* triggerSync;
          })
        )
      );
      persistAuthenticatedAccount(userRef, tokenResponse, clientId);
      storeHasLoginMethod(userRef, true);
    });
  }

  // Refreshes a saved session on a connection of its own, to stay logged in to
  // the active account
  const refreshSavedSession = Effect.fn("RunelinkSession.refreshSavedSession")(
    function* (host: Host, auth: StoredAccountAuth) {
      const secure = yield* resolveHostTransport(host);
      const connection = yield* RunelinkConnection.make({
        host,
        autoReconnect: false,
        transportSecurity: secure ? "secure-only" : "insecure-only",
      });
      yield* connection.connect.pipe(Effect.timeout(AUTH_REQUEST_TIMEOUT_MS));
      return yield* refreshTokens(connection, auth);
    },
    Effect.scoped,
    Effect.provideContext(context)
  );

  const logInLinked = Effect.fn("RunelinkSession.logInLinkedAccount")(
    function* (userRef: UserRef) {
      const { activeAuth: managerAuth } = getAuthSnapshot();
      if (!managerAuth) return yield* new NotConnectedError();
      const savedAuth = () =>
        getState(authAtom).authCache.accounts[accountStorageKey(userRef)] ??
        null;
      const auth = savedAuth();
      // Whether the user logged out, switched accounts, started another login,
      // or removed the linked account meanwhile. Each login has its own client
      // ID, which refreshes keep.
      const isAbandoned = () =>
        explicitAuthenticationInProgress ||
        getAuthSnapshot().activeAuth?.client_id !== managerAuth.client_id ||
        (auth !== null && savedAuth() === null);

      if (auth !== null) {
        const refreshed = yield* refreshSavedSession(userRef.host, auth).pipe(
          Effect.catchTags({
            RunelinkAuthError: () => Effect.succeed("rejected" as const),
            RunelinkNotFoundError: () => Effect.succeed("rejected" as const),
          }),
          // The sync after switching accounts retries other failures.
          Effect.orElseSucceed(() => "unknown" as const)
        );
        // Saved even if abandoned, since the host replaced the saved token
        if (
          typeof refreshed === "object" &&
          savedAuth()?.refresh_token === auth.refresh_token
        ) {
          storeAccountToken(userRef, refreshed.tokens, refreshed.clientId);
        }
        if (isAbandoned()) return;
        if (refreshed !== "rejected") {
          selectAccount(userRef);
          return;
        }
      }

      const clientId = newClientId();
      const reply = yield* sendRequest({
        type: "linked_accounts_log_in",
        data: {
          name: userRef.name,
          client_id: clientId,
          session_name: SESSION_NAME,
        },
      });
      if (isAbandoned()) return;
      persistAuthenticatedAccount(userRef, reply.data, clientId);
    }
  );

  const cancelAuthentication = Effect.sync(() => {
    if (!explicitAuthenticationInProgress) return;
    // Tear down rather than disconnect, since the SDK reconnects on the next
    // request and could finish a cancelled signup's login.
    teardownConnection();
  });

  const reconnectActiveSession = Effect.gen(function* () {
    const { activeAccount, activeAuth } = getAuthSnapshot();
    if (!activeAccount || !activeAuth || explicitAuthenticationInProgress) {
      return;
    }

    teardownConnection();
    setConnectionState({ status: "reconnecting", connectedAccount: null });
    yield* triggerSync;
  });

  // Replacing a connection loads everything again
  const reconnectUnlessResponding = Effect.gen(function* () {
    if (current && currentAuthenticated) {
      const { connection } = current;
      const isResponding = yield* connection
        .request({ type: "ping" }, { connect: false })
        .pipe(Effect.timeout(RESUME_CHECK_TIMEOUT_MS), Effect.isSuccess);
      if (isResponding || !isCurrent(connection)) return;
    }
    yield* reconnectActiveSession;
  });

  yield* followStoredAuth;

  let lastActiveSessionKey = getActiveSessionKey();
  let lastActiveAccount = getAuthSnapshot().activeAccount;
  yield* triggerSync;

  function handleVisibilityChange() {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      return;
    }
    if (
      hiddenAt !== null &&
      (Date.now() - hiddenAt >= RESUME_CHECK_AFTER_MS ||
        getState(connectionAtom).incompatibleHost !== null)
    ) {
      resumeCheck = run(reconnectUnlessResponding);
    }
    hiddenAt = null;
  }
  function handlePageShow(event: PageTransitionEvent) {
    // Restored from the back/forward cache with a dead socket.
    if (event.persisted) run(reconnectActiveSession);
  }
  function handleOnline() {
    run(reconnectActiveSession);
  }

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      document.addEventListener("visibilitychange", handleVisibilityChange);
      window.addEventListener("pageshow", handlePageShow);
      window.addEventListener("online", handleOnline);
      return () => {
        document.removeEventListener(
          "visibilitychange",
          handleVisibilityChange
        );
        window.removeEventListener("pageshow", handlePageShow);
        window.removeEventListener("online", handleOnline);
      };
    }),
    (removeListeners) => Effect.sync(removeListeners)
  );

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      appAtomRegistry.subscribe(authAtom, () => {
        const nextSessionKey = getActiveSessionKey();
        if (nextSessionKey === lastActiveSessionKey) {
          return;
        }

        lastActiveSessionKey = nextSessionKey;
        authRetryAttempt = 0;
        const { activeAccount, activeAuth } = getAuthSnapshot();
        const accountChanged = !sameUserRef(activeAccount, lastActiveAccount);
        lastActiveAccount = activeAccount;
        // Switching accounts or logging out replaces the connection attempt
        // in progress, including a login, and an attempt may never finish if
        // its host stops responding. A finished login has already connected
        // the account it switches to.
        if (
          !activeAuth ||
          (accountChanged &&
            !(currentAuthenticated && connectionMatches(activeAccount)))
        ) {
          teardownConnection();
        }
        run(triggerSync);
      })
    ),
    (unsubscribe) => Effect.sync(unsubscribe)
  );

  yield* Effect.addFinalizer(() => Effect.sync(teardownConnection));

  return RunelinkSession.of({
    request: sendRequest,
    login: passwordAuth(false),
    signup: passwordAuth(true),
    logInLinkedAccount: logInLinked,
    cancelPendingAuthentication: cancelAuthentication,
  });
}

export function layer(handleRunelinkUpdate: (update: WsUpdate) => void) {
  return Layer.effect(
    RunelinkSession,
    Effect.gen(() => make(handleRunelinkUpdate))
  );
}
