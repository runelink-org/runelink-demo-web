import { omitRecordKey } from "./record";
import type { TokenResponse, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Scope from "effect/Scope";
import { getState, setState, stateAtom } from "@/lib/atom-registry";
import {
  APP_CONFIG_STORAGE_KEY,
  AUTH_CACHE_STORAGE_KEY,
  accountStorageKey,
  hasAccount,
  loadBrowserAppConfig,
  loadBrowserAuthCache,
  sameUserRef,
  saveBrowserAppConfig,
  saveBrowserAuthCache,
  upsertAccount,
} from "@/lib/account-storage";
import type {
  BrowserAppConfig,
  BrowserAuthCache,
  StoredAccountAuth,
} from "@/lib/account-storage";
import { reportRunelinkFailure } from "@/lib/runelink-debug";

type AuthState = {
  config: BrowserAppConfig;
  authCache: BrowserAuthCache;
  authError: string | null;
};

// A value that tabs share in local storage. Each change starts from the stored
// value, which other tabs may have changed. Changes that can't be saved, such as
// when storage is full, still apply to this tab, and are saved with the value's
// next change, even over what other tabs changed meanwhile.
function sharedValue<T>(load: () => T, save: (value: T) => void, empty: T) {
  const tryLoad = Option.liftThrowable(load);
  let current = empty;
  let unsaved: readonly ((value: T) => T)[] = [];

  function read(): T {
    const stored = tryLoad();
    // Keeps the current value if storage is blocked
    if (Option.isSome(stored)) {
      current = stored.value;
      for (const apply of unsaved) current = apply(current);
    }
    return current;
  }

  function change(apply: (value: T) => T): T {
    current = apply(read());
    const saved = Result.try(() => {
      save(current);
    });
    if (Result.isSuccess(saved)) {
      unsaved = [];
    } else {
      unsaved = [...unsaved, apply];
      reportRunelinkFailure(
        "warn",
        "Failed to save a change to the accounts",
        saved.failure
      );
    }
    return current;
  }

  return { read, change };
}

const sharedConfig = sharedValue<BrowserAppConfig>(
  loadBrowserAppConfig,
  saveBrowserAppConfig,
  { active_account: null, accounts: [] }
);
const sharedAuthCache = sharedValue<BrowserAuthCache>(
  loadBrowserAuthCache,
  saveBrowserAuthCache,
  { accounts: {} }
);

export const authAtom = stateAtom<AuthState>({
  config: sharedConfig.read(),
  authCache: sharedAuthCache.read(),
  authError: null,
});

// Each tab has its own active account, and lists it even if another tab
// removed it.
function tabConfig(
  activeAccount: UserRef | null,
  accounts: readonly UserRef[]
): BrowserAppConfig {
  return {
    active_account: activeAccount,
    accounts: activeAccount ? upsertAccount(accounts, activeAccount) : accounts,
  };
}

function changeAccounts(
  change: (accounts: readonly UserRef[]) => readonly UserRef[],
  activeAccount: UserRef | null
): BrowserAppConfig {
  const { accounts } = sharedConfig.change((stored) => {
    const changed = change(stored.accounts);
    // Another tab may have removed this tab's active account, which must not
    // come back after a refresh.
    const active = [activeAccount, stored.active_account].find(
      (account) => account !== null && hasAccount(changed, account)
    );
    return { active_account: active ?? null, accounts: changed };
  });
  return tabConfig(activeAccount, accounts);
}

function clearTokenState(
  authCache: BrowserAuthCache,
  userRef: UserRef
): BrowserAuthCache {
  return {
    ...authCache,
    accounts: omitRecordKey(authCache.accounts, accountStorageKey(userRef)),
  };
}

function storeToken(
  userRef: UserRef,
  tokenResponse: TokenResponse,
  clientId: string
): BrowserAuthCache {
  const key = accountStorageKey(userRef);
  const nowInSeconds = Math.floor(Date.now() / 1000);
  const auth: StoredAccountAuth = {
    refresh_token: tokenResponse.refresh_token,
    access_token: tokenResponse.access_token,
    expires_at: nowInSeconds + tokenResponse.expires_in,
    client_id: clientId,
  };
  return sharedAuthCache.change((authCache) => {
    const scope = tokenResponse.scope || authCache.accounts[key]?.scope;
    return {
      ...authCache,
      accounts: { ...authCache.accounts, [key]: { ...auth, scope } },
    };
  });
}

export function persistAuthenticatedAccount(
  userRef: UserRef,
  tokenResponse: TokenResponse,
  clientId: string
): void {
  setState(authAtom, {
    config: changeAccounts(
      (accounts) => upsertAccount(accounts, userRef),
      userRef
    ),
    authCache: storeToken(userRef, tokenResponse, clientId),
    authError: null,
  });
}

export function isSavedAccount(userRef: UserRef): boolean {
  return hasAccount(getState(authAtom).config.accounts, userRef);
}

/**
 * The saved accounts to choose from. Those without a login method that this
 * client supports, such as linked accounts for agents, are only listed while
 * active.
 */
export function getListedAccounts({
  config,
  authCache,
}: Pick<AuthState, "config" | "authCache">): readonly UserRef[] {
  return config.accounts.filter(
    (account) =>
      sameUserRef(account, config.active_account) ||
      !authCache.without_login_method?.includes(accountStorageKey(account))
  );
}

function withLoginMethod(
  authCache: BrowserAuthCache,
  userRef: UserRef,
  hasLoginMethod: boolean
): BrowserAuthCache {
  const key = accountStorageKey(userRef);
  const others = (authCache.without_login_method ?? []).filter(
    (other) => other !== key
  );
  return {
    ...authCache,
    without_login_method: hasLoginMethod ? others : [...others, key],
  };
}

/** Saves whether an account has a login method that this client supports. */
export function storeHasLoginMethod(
  userRef: UserRef,
  hasLoginMethod: boolean
): void {
  setState(authAtom, {
    authCache: sharedAuthCache.change((authCache) =>
      withLoginMethod(authCache, userRef, hasLoginMethod)
    ),
  });
}

export function getActiveAccount(state: AuthState): UserRef | null {
  return state.config.active_account;
}

export function getActiveAccountAuth(
  state: AuthState
): StoredAccountAuth | null {
  const activeAccount = getActiveAccount(state);
  if (!activeAccount) {
    return null;
  }
  return state.authCache.accounts[accountStorageKey(activeAccount)] ?? null;
}

export function selectAccount(userRef: UserRef): void {
  // Adds an unlisted account, such as a linked one with saved tokens, but not a
  // listed one, which another tab may have removed
  const isListed = isSavedAccount(userRef);
  const config = changeAccounts(
    (accounts) => (isListed ? accounts : upsertAccount(accounts, userRef)),
    userRef
  );
  setState(authAtom, { config, authError: null });
}

export function setAuthError(authError: string | null): void {
  setState(authAtom, { authError });
}

export function logoutActive(): void {
  const activeAccount = getState(authAtom).config.active_account;
  if (!activeAccount) return;
  clearAccountAuth(activeAccount);
}

// Returns false if the account was not saved.
export function removeAccount(
  userRef: UserRef,
  { selectNext = true }: { selectNext?: boolean } = {}
): boolean {
  if (!isSavedAccount(userRef)) return false;

  const authCache = sharedAuthCache.change((stored) =>
    withLoginMethod(clearTokenState(stored, userRef), userRef, true)
  );
  let activeAccount = getState(authAtom).config.active_account;
  if (sameUserRef(activeAccount, userRef)) {
    const next = getListedAccounts({
      config: { ...sharedConfig.read(), active_account: null },
      authCache,
    }).find((account) => !sameUserRef(account, userRef));
    activeAccount = selectNext ? (next ?? null) : null;
  }
  const config = changeAccounts(
    (accounts) => accounts.filter((account) => !sameUserRef(account, userRef)),
    activeAccount
  );
  setState(authAtom, { config, authCache, authError: null });
  return true;
}

export function storeAccountToken(
  userRef: UserRef,
  tokenResponse: TokenResponse,
  clientId: string
): void {
  // Refreshes only replace tokens, so the account config is left alone.
  setState(authAtom, {
    authCache: storeToken(userRef, tokenResponse, clientId),
    authError: null,
  });
}

export function clearAccountAuth(userRef: UserRef, errorMessage?: string) {
  setState(authAtom, {
    authCache: sharedAuthCache.change((authCache) =>
      clearTokenState(authCache, userRef)
    ),
    authError: errorMessage ?? null,
  });
}

function syncStoredAuth(): void {
  setState(authAtom, ({ config }) => ({
    config: tabConfig(config.active_account, sharedConfig.read().accounts),
    authCache: sharedAuthCache.read(),
  }));
}

// Tabs share the stored tokens, and a refresh in one tab replaces the refresh
// token, so other tabs follow the stored tokens instead of keeping a replaced
// one. They follow the stored accounts too, so they don't offer removed ones.
// Storage events only fire in the tabs that did not make the change.
export const followStoredAuth: Effect.Effect<void, never, Scope.Scope> =
  Effect.acquireRelease(
    Effect.sync(() => {
      function handleStorage(event: StorageEvent) {
        if (
          event.key === APP_CONFIG_STORAGE_KEY ||
          event.key === AUTH_CACHE_STORAGE_KEY ||
          event.key === null
        ) {
          syncStoredAuth();
        }
      }
      window.addEventListener("storage", handleStorage);
      // Catch up on changes made since the cache was first loaded.
      syncStoredAuth();
      return handleStorage;
    }),
    (handleStorage) =>
      Effect.sync(() => {
        window.removeEventListener("storage", handleStorage);
      })
  ).pipe(Effect.asVoid);
