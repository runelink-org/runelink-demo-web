import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as LoginsStoreModule from "../src/lib/logins-store.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import { RunelinkNotFoundError } from "@runelink/sdk";
import type { Login, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as fixtures from "./fixtures.ts";
import { controlledSession } from "./session-fixture.ts";
import type { PendingRequest } from "./session-fixture.ts";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let logins: typeof LoginsStoreModule;
let session: RunelinkSessionModule.RunelinkSession["Service"];
let sessionTag: typeof RunelinkSessionModule.RunelinkSession;

const requests: PendingRequest[] = [];
const ana = fixtures.userRef({ name: "ana", host: "localhost" });
const ben = fixtures.userRef({ name: "ben", host: "localhost" });

function apiToken(n: number): Login {
  return fixtures.login({
    id: fixtures.uuid(n),
    kind: "api_token",
    name: `token ${String(n)}`,
    created_at: "2026-11-30T12:00:00Z",
  });
}

function activate(account: UserRef | null) {
  registry.set(authStore.authAtom, {
    config: { active_account: account, accounts: account ? [account] : [] },
    authCache: { accounts: {} },
    authError: null,
  });
}

/** Replies to the three requests of a load, the oldest ones unanswered. */
function replyToLoad(data: readonly Login[]) {
  const [first, second, third] = requests.splice(0, 3);
  first?.resolve({ type: "logins_get_all", data });
  second?.resolve({ type: "login_sessions_get_all", data: [] });
  third?.resolve({ type: "linked_accounts_get_all", data: [] });
}

function loadedLogins() {
  return registry.get(logins.loginsAtom).loaded?.logins;
}

beforeAll(() =>
  Effect.gen(function* () {
    vi.stubGlobal("window", {
      location: { protocol: "http:" },
      localStorage: { getItem: () => null, setItem: () => undefined },
    });
    const session$ = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    );
    sessionTag = session$.RunelinkSession;
    session = controlledSession(requests);
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    authStore = yield* Effect.promise(() => import("../src/lib/auth-store.ts"));
    logins = yield* Effect.promise(() => import("../src/lib/logins-store.ts"));
  })
);

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  requests.length = 0;
  activate(null);
  activate(ana);
});

it.effect("a slow load keeps a token created while it ran", () =>
  Effect.gen(function* () {
    registry.set(logins.loginsAtom, {
      loaded: { logins: [apiToken(1)], sessions: [], linkedAccounts: [] },
    });
    const load = yield* Effect.forkScoped(logins.loadLogins(), {
      startImmediately: true,
    });
    const create = yield* Effect.forkScoped(
      logins.createApiToken({ name: "token 2", expires_at: null }),
      { startImmediately: true }
    );
    requests.pop()?.resolve({
      type: "logins_create_api_token",
      data: { login: apiToken(2), token: "secret" },
    });
    yield* Fiber.join(create);
    // From before the token was created
    replyToLoad([apiToken(1)]);
    yield* Effect.yieldNow;
    assert.deepEqual(loadedLogins(), [apiToken(1), apiToken(2)]);

    replyToLoad([apiToken(1), apiToken(2), apiToken(3)]);
    yield* Fiber.join(load);
    assert.deepEqual(loadedLogins(), [apiToken(1), apiToken(2), apiToken(3)]);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("a slow load is dropped once another account is active", () =>
  Effect.gen(function* () {
    const load = yield* Effect.forkScoped(logins.loadLogins(), {
      startImmediately: true,
    });
    activate(ben);
    replyToLoad([apiToken(1)]);
    yield* Fiber.join(load);
    assert.equal(loadedLogins(), undefined);
    assert.equal(requests.length, 0);
  }).pipe(Effect.provideService(sessionTag, session))
);

it.effect("removing a replaced password loads the new one", () =>
  Effect.gen(function* () {
    const old = { ...apiToken(1), kind: "password" as const };
    const replacement = { ...apiToken(2), kind: "password" as const };
    registry.set(logins.loginsAtom, {
      loaded: { logins: [old], sessions: [], linkedAccounts: [] },
    });
    // Known in this tab only, since nothing is saved here
    authStore.storeHasLoginMethod(ana, false);
    const remove = yield* Effect.forkScoped(logins.deleteLogin(old), {
      startImmediately: true,
    });
    requests
      .pop()
      ?.reject(
        new RunelinkNotFoundError({ hostMessage: "Not found", details: null })
      );
    yield* Effect.yieldNow;
    replyToLoad([replacement]);
    yield* Fiber.join(remove);
    assert.deepEqual(loadedLogins(), [replacement]);
    assert.deepEqual(
      registry.get(authStore.authAtom).authCache.without_login_method ?? [],
      []
    );
  }).pipe(Effect.provideService(sessionTag, session))
);
