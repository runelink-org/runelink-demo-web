import { UserRefSchema, validateHost, validateUsername } from "@runelink/sdk";
import type { UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { reportRunelinkFailure } from "@/lib/runelink-debug";

export const APP_CONFIG_STORAGE_KEY = "runelink.demo.app-config";
export const AUTH_CACHE_STORAGE_KEY = "runelink.demo.auth-cache";

const StoredAccountAuthSchema = Schema.Struct({
  refresh_token: Schema.String,
  access_token: Schema.optional(Schema.String),
  expires_at: Schema.optional(Schema.Int),
  client_id: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
});

const BrowserAppConfigSchema = Schema.Struct({
  active_account: Schema.NullOr(UserRefSchema).pipe(
    Schema.withDecodingDefault(Effect.succeed(null))
  ),
  accounts: Schema.Array(UserRefSchema).pipe(
    Schema.withDecodingDefault(Effect.succeed([]))
  ),
});

const BrowserAuthCacheSchema = Schema.Struct({
  accounts: Schema.Record(Schema.String, StoredAccountAuthSchema).pipe(
    Schema.withDecodingDefault(Effect.succeed({}))
  ),
  // The accounts known to have no login method that this client supports. They
  // stay here after logging out, so that they stay hidden.
  without_login_method: Schema.Array(Schema.String).pipe(Schema.optional),
});

export type StoredAccountAuth = typeof StoredAccountAuthSchema.Type;
export type BrowserAppConfig = typeof BrowserAppConfigSchema.Type;
export type BrowserAuthCache = typeof BrowserAuthCacheSchema.Type;

const decodeBrowserAppConfig = Schema.decodeUnknownOption(
  Schema.fromJsonString(BrowserAppConfigSchema)
);
const decodeBrowserAuthCache = Schema.decodeUnknownOption(
  Schema.fromJsonString(BrowserAuthCacheSchema)
);

/** Gets a value, or null if there is none or storage is blocked. */
export function tryGetItem(key: string): string | null {
  const getItem = Option.liftThrowable(() => window.localStorage.getItem(key));
  return Option.getOrNull(getItem());
}

/** Saves a value, or returns none if it can't, such as when storage is full. */
export const trySetItem = Option.liftThrowable((key: string, value: string) => {
  window.localStorage.setItem(key, value);
});

// Moves a value to the first unused backup key, without replacing an earlier
// backup, or leaves it in place until the next save if it can't.
function tryBackUp(key: string, value: string): Option.Option<string> {
  let backupKey = `${key}.bak`;
  for (
    let index = 1;
    window.localStorage.getItem(backupKey) !== null;
    index++
  ) {
    backupKey = `${key}.bak.${index}`;
  }
  return trySetItem(backupKey, value).pipe(
    Option.map(() => {
      window.localStorage.removeItem(key);
      return backupKey;
    })
  );
}

// Data that doesn't decode, such as data saved by an older version, isn't
// migrated. It is moved to a `.bak` key and replaced with the fallback. Throws
// if storage is blocked.
export function loadStoredJson<T>(
  key: string,
  decode: (input: unknown) => Option.Option<T>,
  fallback: T
): T {
  const rawValue = window.localStorage.getItem(key);
  if (rawValue == null || rawValue === "") return fallback;

  return Option.getOrElse(decode(rawValue), () => {
    const backedUp = tryBackUp(key, rawValue);
    // Not the stored value itself, which may hold tokens
    reportRunelinkFailure(
      "warn",
      Option.match(backedUp, {
        onNone: () => `Couldn't read or back up ${key}`,
        onSome: (backupKey) =>
          `Couldn't read ${key}, so it was moved to ${backupKey}`,
      }),
      undefined
    );
    return fallback;
  });
}

function saveStoredJson(key: string, value: unknown): void {
  window.localStorage.setItem(key, JSON.stringify(value));
}

export function normalizeAccountInput(input: {
  name: string;
  host: string;
}): UserRef {
  return {
    name: validateUsername(input.name),
    host: validateHost(input.host),
  };
}

/** The host that a person entered, if it is one. */
export const enteredHost = Option.liftThrowable(validateHost);

const enteredAccount = Option.liftThrowable(normalizeAccountInput);

/**
 * The user that a person entered as NAME@HOST, or as NAME on the default host,
 * if it is one.
 */
export function enteredUserRef(
  input: string,
  defaultHost?: string
): Option.Option<UserRef> {
  const [name, host = defaultHost, ...rest] = input.trim().split("@");
  if (name === undefined || host === undefined || rest.length > 0) {
    return Option.none();
  }
  return enteredAccount({ name, host });
}

const listFormat = new Intl.ListFormat("en");

/**
 * Why a DM couldn't start or add the missing users, with a hint for any that
 * were entered without a host and so were looked for on the account's host.
 * `otherReason` continues the sentence, for errors that could mean either.
 */
export function unknownUserMessage(
  missing: readonly [UserRef, ...UserRef[]],
  entries: readonly string[],
  account: UserRef | null,
  otherReason = ""
): string {
  const names = listFormat.format(missing.map(accountStorageKey));
  const subject =
    missing.length > 1
      ? `${names} don't exist${otherReason}.`
      : `${names} doesn't exist${otherReason}.`;
  if (account === null) return subject;
  const enteredWithoutHost = missing.filter((userRef) =>
    entries.some(
      (entry) =>
        !entry.includes("@") &&
        sameUserRef(
          userRef,
          Option.getOrNull(enteredUserRef(entry, account.host))
        )
    )
  );
  const [only, ...others] = enteredWithoutHost;
  if (only === undefined) return subject;
  return others.length === 0
    ? `${subject} Try specifying a host with "${only.name}@<host>" if their account is not on ${account.host}.`
    : `${subject} Try specifying hosts with "name@host" if their accounts are not on ${account.host}.`;
}

export function accountStorageKey(userRef: UserRef): string {
  return `${userRef.name}@${userRef.host}`;
}

export function sameUserRef(
  left: UserRef | null,
  right: UserRef | null
): boolean {
  if (!left || !right) {
    return left === right;
  }

  return left.name === right.name && left.host === right.host;
}

export function hasAccount(
  accounts: readonly UserRef[],
  userRef: UserRef
): boolean {
  return accounts.some((account) => sameUserRef(account, userRef));
}

export function upsertAccount(
  accounts: readonly UserRef[],
  userRef: UserRef
): readonly UserRef[] {
  return hasAccount(accounts, userRef) ? accounts : [...accounts, userRef];
}

export function loadBrowserAppConfig(): BrowserAppConfig {
  return loadStoredJson(APP_CONFIG_STORAGE_KEY, decodeBrowserAppConfig, {
    active_account: null,
    accounts: [],
  });
}

export function saveBrowserAppConfig(config: BrowserAppConfig): void {
  saveStoredJson(APP_CONFIG_STORAGE_KEY, config);
}

export function loadBrowserAuthCache(): BrowserAuthCache {
  return loadStoredJson(AUTH_CACHE_STORAGE_KEY, decodeBrowserAuthCache, {
    accounts: {},
  });
}

export function saveBrowserAuthCache(cache: BrowserAuthCache): void {
  saveStoredJson(AUTH_CACHE_STORAGE_KEY, cache);
}
