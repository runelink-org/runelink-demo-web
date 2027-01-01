import type {
  AppAuthorizationRequest,
  Login,
  LoginId,
  LoginSession,
  LoginSessionId,
  NewApiToken,
  NewLinkedAccount,
  User,
} from "@runelink/sdk";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import { sameUserRef } from "@/lib/account-storage";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import {
  authAtom,
  clearAccountAuth,
  getActiveAccount,
  logoutActive,
  storeHasLoginMethod,
} from "@/lib/auth-store";
import { fetchUntilCurrent } from "@/lib/fetch-until-current";
import { connectionAtom, request } from "@/lib/runelink-session";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";
import { cacheUsers } from "@/lib/users-store";

const END_SESSION_TIMEOUT_MS = 3000;

type LoadedLogins = {
  logins: readonly Login[];
  sessions: readonly LoginSession[];
  linkedAccounts: readonly User[];
};

// How the active account can log in, and the accounts it manages. Hosts send
// no updates for these, so they are loaded when they are shown, and again when
// the user comes back or asks for it.
type LoginsState = { loaded: LoadedLogins | null };

const initialState: LoginsState = { loaded: null };

export const loginsAtom = stateAtom(initialState);

function changeLoaded(
  change: (loaded: LoadedLogins) => Partial<LoadedLogins>
): void {
  setState(loginsAtom, ({ loaded }) =>
    loaded === null ? {} : { loaded: { ...loaded, ...change(loaded) } }
  );
}

// Whether this client can log in to an account with one of these. A manager
// logs in from its own account's settings instead.
function hasSupportedLogin(logins: readonly Login[]): boolean {
  return logins.some(({ kind }) => kind === "password");
}

/**
 * Gets the active account's logins, and saves whether this client supports any
 * of them, which decides whether the account is listed while it isn't active.
 */
export const fetchLogins = Effect.fn("Logins.fetch")(function* () {
  const account = authAtom.pipe(getState, getActiveAccount);
  const { data } = yield* request({ type: "logins_get_all" });
  if (account) storeHasLoginMethod(account, hasSupportedLogin(data));
  return data;
});

export const loadLogins = Effect.fn("Logins.load")(function* () {
  const account = authAtom.pipe(getState, getActiveAccount);
  yield* fetchUntilCurrent(
    // Each load and change replaces it
    () => getState(loginsAtom).loaded,
    () => !sameUserRef(account, authAtom.pipe(getState, getActiveAccount)),
    Effect.all(
      [
        fetchLogins(),
        request({ type: "login_sessions_get_all" }),
        request({ type: "linked_accounts_get_all" }),
      ],
      { concurrency: "unbounded" }
    ),
    ([logins, sessions, linkedAccounts], isCurrent) => {
      // What replaced it meanwhile is newer
      if (!isCurrent) return;
      cacheUsers(linkedAccounts.data);
      setState(loginsAtom, {
        loaded: {
          logins,
          // The current session first. An app is one login, however many
          // sessions it has.
          sessions: Arr.sortWith(
            sessions.data.filter(({ login_kind }) => login_kind !== "app"),
            ({ current }) => !current,
            Order.Boolean
          ),
          linkedAccounts: linkedAccounts.data,
        },
      });
    }
  );
});

export const createPassword = Effect.fn("Logins.createPassword")(function* (
  password: string
) {
  const account = authAtom.pipe(getState, getActiveAccount);
  const { data } = yield* request({
    type: "logins_create_password",
    data: { password },
  }).pipe(
    // Another client already created one
    Effect.tapErrorTag("RunelinkConflictError", () =>
      Effect.ignore(loadLogins())
    )
  );
  if (account) storeHasLoginMethod(account, true);
  changeLoaded(({ logins }) => ({ logins: [...logins, data] }));
});

export const createApiToken = Effect.fn("Logins.createApiToken")(function* (
  newApiToken: NewApiToken
) {
  const { data } = yield* request({
    type: "logins_create_api_token",
    data: newApiToken,
  });
  // A load can include the token before the reply that created it arrives
  changeLoaded(({ logins }) => ({
    logins: [...logins.filter(({ id }) => id !== data.login.id), data.login],
  }));
  return data;
});

export const renameApiToken = Effect.fn("Logins.renameApiToken")(function* (
  loginId: LoginId,
  name: string
) {
  const { data } = yield* request({
    type: "logins_update_api_token",
    data: { login_id: loginId, api_token_update: { name } },
  }).pipe(
    // Another client already revoked it
    Effect.tapErrorTag("RunelinkNotFoundError", () =>
      Effect.ignore(loadLogins())
    )
  );
  changeLoaded(({ logins }) => ({
    logins: logins.map((login) => (login.id === data.id ? data : login)),
  }));
});

/** Whether deleting a login logs out this client. */
export function isCurrentLogin(
  login: Login,
  sessions: readonly LoginSession[]
): boolean {
  // An account has one password at most, API tokens have no sessions, and those
  // of apps aren't listed.
  return sessions.some(
    (session) => session.current && session.login_kind === login.kind
  );
}

/** Deletes a login, along with the sessions it started. */
export const deleteLogin = Effect.fn("Logins.delete")(function* (login: Login) {
  const sessions = getState(loginsAtom).loaded?.sessions ?? [];
  const isCurrent = isCurrentLogin(login, sessions);
  const account = authAtom.pipe(getState, getActiveAccount);
  const reply = yield* request({
    type: "logins_delete",
    data: { login_id: login.id },
  }).pipe(
    // Another client already deleted it, and may have replaced it
    Effect.catchTags({
      RunelinkNotFoundError: () => loadLogins().pipe(Effect.as(null)),
    })
  );
  if (reply === null) return;
  // An account has one password at most, so no supported login is left
  if (account && hasSupportedLogin([login])) {
    storeHasLoginMethod(account, false);
  }
  if (isCurrent) {
    // The host only logs out the connection, which stays open
    logoutActive();
    return;
  }
  changeLoaded((loaded) => ({
    logins: loaded.logins.filter(({ id }) => id !== login.id),
    sessions: loaded.sessions.filter(
      ({ login_kind }) => login_kind !== login.kind
    ),
  }));
});

export const deleteLoginSession = Effect.fn("Logins.deleteSession")(function* (
  sessionId: LoginSessionId
) {
  yield* request({
    type: "login_sessions_delete",
    data: { session_id: sessionId },
  }).pipe(
    // Already over, such as by logging out
    Effect.catchTags({ RunelinkNotFoundError: () => Effect.void })
  );
  changeLoaded(({ sessions }) => ({
    sessions: sessions.filter(({ id }) => id !== sessionId),
  }));
});

const endCurrentSession = Effect.fn("Logins.endCurrentSession")(function* () {
  const { data } = yield* request({ type: "login_sessions_get_all" });
  const session = data.find(({ current }) => current);
  if (session) yield* deleteLoginSession(session.id);
});

/** Logs out the active account, and ends its session if the host responds. */
export const logOut = Effect.fn("Logins.logOut")(function* () {
  const account = authAtom.pipe(getState, getActiveAccount);
  if (!account) return;
  // Requests wait for a lost connection to return, but logging out shouldn't.
  if (getState(connectionAtom).status === "connected") {
    yield* endCurrentSession().pipe(
      Effect.timeout(END_SESSION_TIMEOUT_MS),
      Effect.ignore
    );
  }
  clearAccountAuth(account);
});

export const createLinkedAccount = Effect.fn("Logins.createLinkedAccount")(
  function* (newAccount: NewLinkedAccount) {
    const { data } = yield* request({
      type: "linked_accounts_create",
      data: newAccount,
    });
    cacheUsers([data]);
    changeLoaded(({ linkedAccounts }) => ({
      linkedAccounts: [
        ...linkedAccounts.filter((user) => !sameUserRef(user, data)),
        data,
      ],
    }));
  }
);

/** Loads what the user needs to decide whether to connect an app. */
export const loadAppAuthorization = Effect.fn("Logins.loadAppAuthorization")(
  function* (appRequest: AppAuthorizationRequest) {
    const [preview, linkedAccounts] = yield* Effect.all(
      [
        request({ type: "apps_preview_authorization", data: appRequest }),
        request({ type: "linked_accounts_get_all" }),
      ],
      { concurrency: "unbounded" }
    );
    cacheUsers(linkedAccounts.data);
    return { preview: preview.data, linkedAccounts: linkedAccounts.data };
  }
);

/**
 * Connects an app to the active account, or to one of its linked accounts, and
 * sends the user back to the app.
 */
export const authorizeApp = Effect.fn("Logins.authorizeApp")(function* (
  appRequest: AppAuthorizationRequest,
  linkedAccountName: string | null
) {
  const { data } = yield* request({
    type: "apps_authorize",
    data: { request: appRequest, linked_account_name: linkedAccountName },
  });
  yield* Effect.sync(() => {
    window.location.assign(data.redirect_url);
  });
});

bindStoreToActiveAccount(() => {
  setState(loginsAtom, initialState);
});
