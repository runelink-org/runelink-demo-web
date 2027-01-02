import * as fixtures from "./fixtures.ts";
import type * as AtomRegistryModule from "../src/lib/atom-registry.ts";
import type * as HostTransportModule from "../src/lib/host-transport.ts";
import type * as AuthStoreModule from "../src/lib/auth-store.ts";
import type * as LoginsStoreModule from "../src/lib/logins-store.ts";
import type * as RunelinkSessionModule from "../src/lib/runelink-session.ts";
import type * as SdkModule from "@runelink/sdk";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, it, vi } from "@effect/vitest";
import * as Context from "effect/Context";
import type * as RunelinkUpdatesModule from "../src/lib/runelink-updates.ts";
import type * as PresenceStoreModule from "../src/lib/presence-store.ts";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import type { RequestFailure } from "../src/lib/runelink-session.ts";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { WsEnvelopeSchema } from "@runelink/sdk";
import * as Socket from "effect/socket/Socket";
import * as TestClock from "effect/testing/TestClock";

let registry: typeof AtomRegistryModule.appAtomRegistry;
let authStore: typeof AuthStoreModule;
let hostTransport: typeof HostTransportModule;
let loginsStore: typeof LoginsStoreModule;
let session$: typeof RunelinkSessionModule;
let handleRunelinkUpdate: typeof RunelinkUpdatesModule.handleRunelinkUpdate;
let presenceStore: typeof PresenceStoreModule;
let sockets: FakeSocket[];
// Whether new sockets never open, like a host that stops responding
let stalled: boolean;
// Whether the host refuses encrypted sockets
let refusesSecure: boolean;
// Requests written to the sockets, and the auth replies delivered, in order
type Sent = {
  socket: FakeSocket;
  request: SdkModule.WsRequestEnvelope["data"];
  answered?: boolean;
};
type TraceEntry = Sent | { socket: FakeSocket; replied: string };
let trace: TraceEntry[];
function isSent(entry: TraceEntry): entry is Sent {
  return "request" in entry;
}
const originals = {
  fetch: globalThis.fetch,
  window: globalThis.window,
  document: globalThis.document,
};
const account = fixtures.userRef({ name: "test", host: "localhost" });
const other = fixtures.userRef({ name: "other", host: "localhost" });

// A host that accepts every offered capability and lets the test answer
// requests
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeEnvelope = Schema.decodeUnknownSync(
  Schema.fromJsonString(WsEnvelopeSchema)
);
class FakeSocket extends EventTarget {
  readyState = 0;
  constructor(url: string) {
    super();
    sockets.push(this);
    if (stalled) return;
    if (refusesSecure && url.startsWith("wss:")) {
      queueMicrotask(() => {
        this.close(1006);
      });
      return;
    }
    queueMicrotask(() => {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    });
  }
  send(text: string | Uint8Array<ArrayBuffer>) {
    const raw =
      typeof text === "string" ? text : new TextDecoder().decode(text);
    const message = decodeEnvelope(raw);
    if (message.type === "request") {
      trace.push({ socket: this, request: message.data });
      return;
    }
    if (message.type !== "hello") return;
    const capabilities = Object.fromEntries(
      Object.entries(message.data.capabilities).map(([id, versions]) => [
        id,
        versions[0],
      ])
    );
    this.receive({
      type: "welcome",
      data: { negotiation_version: 1, server_version: "test", capabilities },
    });
  }
  reply(entry: Sent, reply: object) {
    const { request } = entry;
    entry.answered = true;
    const data = JSON.stringify({
      type: "reply",
      data: {
        request_id: request.request_id,
        event_id: request.request_id,
        reply,
      },
    });
    queueMicrotask(() => {
      trace.push({ socket: this, replied: request.request.type });
      this.dispatchEvent(Object.assign(new Event("message"), { data }));
    });
  }
  receive(message: object) {
    const data = JSON.stringify(message);
    queueMicrotask(() => {
      this.dispatchEvent(Object.assign(new Event("message"), { data }));
    });
  }
  close(code = 1000, reason = "") {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }
}

// Yields to the socket and session fibers without advancing the test clock.
const waitFor = Effect.fn("SessionTest.waitFor")(function* <
  A extends object | boolean | null | undefined,
>(find: () => A) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = find();
    if (found != null && found !== false) return found;
    yield* Effect.yieldNow;
  }
  return assert.fail(
    `Expected session work to settle (status: ${registry.get(session$.connectionAtom).status}, requests: ${trace.map((entry) => (isSent(entry) ? entry.request.request.type : undefined)).join(",")})`
  );
});

const sentIndex = (type: string) =>
  trace.findIndex(
    (entry) => isSent(entry) && entry.request.request.type === type
  );

// Waits for the latest socket's unanswered request of `type`
const waitForRequest = (type: string) =>
  waitFor(() =>
    trace.find(
      (entry): entry is Sent =>
        entry.socket === sockets.at(-1) &&
        isSent(entry) &&
        entry.request.request.type === type &&
        !entry.answered
    )
  );

beforeAll(() =>
  Effect.gen(function* () {
    ({ appAtomRegistry: registry } = yield* Effect.promise(
      () => import("../src/lib/atom-registry.ts")
    ));
    authStore = yield* Effect.promise(() => import("../src/lib/auth-store.ts"));
    hostTransport = yield* Effect.promise(
      () => import("../src/lib/host-transport.ts")
    );
    session$ = yield* Effect.promise(
      () => import("../src/lib/runelink-session.ts")
    );
    ({ handleRunelinkUpdate } = yield* Effect.promise(
      () => import("../src/lib/runelink-updates.ts")
    ));
    loginsStore = yield* Effect.promise(
      () => import("../src/lib/logins-store.ts")
    );
    presenceStore = yield* Effect.promise(
      () => import("../src/lib/presence-store.ts")
    );
  })
);

afterAll(() => {
  Object.assign(globalThis, originals);
});

beforeEach(() => {
  sockets = [];
  trace = [];
  stalled = false;
  refusesSecure = false;
  const authCache = {
    accounts: {
      "test@localhost": {
        refresh_token: "test",
        access_token: "test",
        client_id: "test",
      },
      "other@localhost": {
        refresh_token: "other",
        access_token: "other",
        client_id: "other",
      },
    },
  };
  const config = { active_account: account, accounts: [account, other] };
  // The session reloads the stored accounts and tokens when it starts.
  const storage = new Map([
    ["runelink.demo.app-config", JSON.stringify(config)],
    ["runelink.demo.auth-cache", JSON.stringify(authCache)],
  ]);
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      location: { protocol: "https:" },
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    })
  );
  vi.stubGlobal("document", new EventTarget());
  globalThis.fetch = () => Promise.resolve(new Response("", { status: 200 }));
  registry.set(authStore.authAtom, {
    config,
    authCache,
    authError: null,
  });
});

// A whole-test watchdog. Waits inside the tests are bounded more tightly.
const options = { timeout: 10_000 };

function withSession<A, E, R>(
  body: (
    session: (typeof RunelinkSessionModule)["RunelinkSession"]["Service"]
  ) => Effect.Effect<A, E, R>
) {
  return Effect.flatMap(
    Layer.build(session$.layer(handleRunelinkUpdate)).pipe(
      Effect.provideService(
        Socket.WebSocketConstructor,
        (url) => new FakeSocket(url)
      )
    ),
    (context) => body(Context.get(context, session$.RunelinkSession))
  );
}

const authenticate = Effect.fn("SessionTest.authenticate")(function* () {
  const auth = yield* waitForRequest("auth_token_access");
  auth.socket.reply(auth, {
    type: "auth_token_access",
    data: { type: "authenticated", data: { user_ref: account } },
  });
  yield* waitFor(
    () => registry.get(session$.connectionAtom).status === "connected"
  );
});

it.effect(
  "a request made during a reconnect is sent once reauthenticated",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* authenticate();
        // Coming back online replaces the socket.
        window.dispatchEvent(new Event("online"));
        const ping = yield* Effect.forkScoped(
          session.request({ type: "ping" }),
          { startImmediately: true }
        );
        yield* authenticate();
        assert.equal(sockets.length, 2);

        const sent = yield* waitForRequest("ping");
        sent.socket.reply(sent, { type: "pong" });
        const authReplied = trace.findLastIndex(
          (entry) => "replied" in entry && entry.replied === "auth_token_access"
        );
        assert.ok(
          sentIndex("ping") > authReplied,
          "sent before authenticating"
        );
        assert.equal((yield* Fiber.join(ping)).type, "pong");
      })
    ),
  options
);

// Returns to the app after 10 seconds in the background
const resume = () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(0);
  Object.assign(document, { visibilityState: "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
  now.mockReturnValue(10_000);
  Object.assign(document, { visibilityState: "visible" });
  document.dispatchEvent(new Event("visibilitychange"));
  now.mockRestore();
};

it.effect(
  "returning to the app keeps a connection whose host responds",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* authenticate();
        resume();
        const request = yield* Effect.forkScoped(
          session.request({ type: "login_sessions_get_all" }),
          { startImmediately: true }
        );
        const ping = yield* waitForRequest("ping");
        assert.equal(sentIndex("login_sessions_get_all"), -1);
        ping.socket.reply(ping, { type: "pong" });

        const sent = yield* waitForRequest("login_sessions_get_all");
        sent.socket.reply(sent, { type: "login_sessions_get_all", data: [] });
        yield* Fiber.join(request);
        assert.equal(sockets.length, 1);
        assert.equal(registry.get(session$.connectionAtom).status, "connected");
      })
    ),
  options
);

it.effect(
  "returning to the app replaces a connection whose host doesn't respond",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* authenticate();
        resume();
        const request = yield* Effect.forkScoped(
          session.request({ type: "login_sessions_get_all" }),
          { startImmediately: true }
        );
        yield* waitForRequest("ping");
        yield* TestClock.adjust("3 seconds");
        yield* authenticate();
        assert.equal(sockets.length, 2);
        assert.equal(sockets[0].readyState, 3);

        const sent = yield* waitForRequest("login_sessions_get_all");
        sent.socket.reply(sent, { type: "login_sessions_get_all", data: [] });
        yield* Fiber.join(request);
      })
    ),
  options
);

it.effect(
  "a request waiting for a check fails if the account is switched",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* authenticate();
        resume();
        const request = yield* Effect.forkScoped(
          session.request({ type: "login_sessions_get_all" }),
          { startImmediately: true }
        );
        yield* waitForRequest("ping");
        authStore.selectAccount(other);

        assert.equal(
          (yield* request.pipe(Fiber.join, Effect.flip))._tag,
          "SessionChangedError"
        );
        assert.equal(sentIndex("login_sessions_get_all"), -1);
      })
    ),
  options
);

it.effect(
  "a waiting request fails if the account is switched",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* waitForRequest("auth_token_access");
        const ping = yield* Effect.forkScoped(
          session.request({ type: "ping" }),
          {
            startImmediately: true,
          }
        );
        const previousSocket = sockets.at(-1);
        // Switching back does not revive the request.
        authStore.selectAccount(other);
        authStore.selectAccount(account);

        assert.equal(
          (yield* ping.pipe(Fiber.join, Effect.flip))._tag,
          "SessionChangedError"
        );
        yield* waitFor(() => sockets.at(-1) !== previousSocket);
        yield* authenticate();
        assert.equal(sentIndex("ping"), -1);
      })
    ),
  options
);

it.effect(
  "a waiting request fails on logout",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* waitForRequest("auth_token_access");
        const ping = yield* Effect.forkScoped(
          session.request({ type: "ping" }),
          {
            startImmediately: true,
          }
        );
        authStore.logoutActive();

        assert.equal(
          (yield* ping.pipe(Fiber.join, Effect.flip))._tag,
          "NotConnectedError"
        );
        assert.equal(sentIndex("ping"), -1);
      })
    ),
  options
);

it.effect(
  "switching accounts replaces a connection that never opens",
  () => {
    stalled = true;
    return withSession(() =>
      Effect.gen(function* () {
        yield* waitFor(() => sockets.length === 1);
        stalled = false;
        authStore.selectAccount(other);

        const auth = yield* waitForRequest("auth_token_access");
        const { request } = auth.request;
        assert.equal(request.type, "auth_token_access");
        assert.equal(request.data.access_token, "other");
        assert.equal(sockets[0].readyState, 3);
      })
    );
  },
  options
);

// As if an earlier visit had connected to the host securely
const rememberSecureHost = () => {
  window.localStorage.setItem(
    "runelink.demo.host-transports",
    encodeJson({ localhost: { secure: true } })
  );
};

// As a host that only answers unencrypted requests
const refuseSecureFetch = () => {
  globalThis.fetch = (input) =>
    typeof input === "string" && input.startsWith("https:")
      ? Promise.reject(new TypeError("Failed to fetch"))
      : Promise.resolve(new Response("", { status: 200 }));
};

// Racing nothing never settles
const neverAnswer = () => Promise.race<Response>([]);

it.effect(
  "a new host is checked before it is dialed",
  () => {
    globalThis.fetch = neverAnswer;
    return withSession(() =>
      Effect.gen(function* () {
        for (let turn = 0; turn < 100; turn += 1) yield* Effect.yieldNow;
        assert.equal(sockets.length, 0);
      })
    );
  },
  options
);

it.effect(
  "a host that was secure before is dialed without waiting for its check",
  () => {
    rememberSecureHost();
    globalThis.fetch = neverAnswer;
    return withSession(() => authenticate());
  },
  options
);

it.effect(
  "a host that was secure before is retried if its check fails",
  () => {
    rememberSecureHost();
    stalled = true;
    const respond = globalThis.fetch;
    globalThis.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
    return withSession(() =>
      Effect.gen(function* () {
        const { lastError } = yield* waitFor(() => {
          const state = registry.get(session$.connectionAtom);
          return state.status === "reconnecting" ? state : null;
        });
        assert.match(lastError ?? "", /Unable to connect securely/u);
        assert.equal(sockets[0].readyState, 3);

        stalled = false;
        globalThis.fetch = respond;
        yield* TestClock.adjust("5 seconds");
        yield* authenticate();
      })
    );
  },
  options
);

it.effect(
  "a host that is no longer secure asks before connecting unencrypted",
  () => {
    rememberSecureHost();
    window.location.protocol = "http:";
    refusesSecure = true;
    refuseSecureFetch();
    return withSession(() =>
      Effect.gen(function* () {
        const prompt = yield* waitFor(() =>
          registry.get(hostTransport.hostTransportPromptAtom)
        );
        assert.equal(prompt.host, "localhost");
        prompt.respond(true);
        yield* waitFor(
          () => registry.get(session$.connectionAtom).status === "reconnecting"
        );
        yield* TestClock.adjust("5 seconds");
        yield* authenticate();
      })
    );
  },
  options
);

it.effect(
  "a host that was secure before isn't dialed again once its check rejects it",
  () => {
    rememberSecureHost();
    stalled = true;
    globalThis.fetch = () => Promise.resolve(new Response("", { status: 404 }));
    return withSession(() =>
      Effect.gen(function* () {
        const { lastError } = yield* waitFor(() => {
          const state = registry.get(session$.connectionAtom);
          return state.status === "disconnected" && state.lastError !== null
            ? state
            : null;
        });
        assert.match(lastError ?? "", /HTTP 404/u);
        stalled = false;
        yield* TestClock.adjust("1 minute");
        assert.equal(sockets.length, 1);
        assert.equal(sockets[0].readyState, 3);
        const state = registry.get(session$.connectionAtom);
        assert.equal(state.status, "disconnected");
        assert.equal(state.lastError, lastError);
      })
    );
  },
  options
);

it.effect(
  "a host isn't dialed again once an unencrypted connection is declined",
  () => {
    rememberSecureHost();
    window.location.protocol = "http:";
    refusesSecure = true;
    refuseSecureFetch();
    return withSession(() =>
      Effect.gen(function* () {
        const prompt = yield* waitFor(() =>
          registry.get(hostTransport.hostTransportPromptAtom)
        );
        prompt.respond(false);
        yield* waitFor(
          () => registry.get(session$.connectionAtom).status === "disconnected"
        );
        const dialed = sockets.length;
        yield* TestClock.adjust("1 minute");
        assert.equal(sockets.length, dialed);
        assert.match(
          registry.get(session$.connectionAtom).lastError ?? "",
          /was not approved/u
        );
      })
    );
  },
  options
);

it.effect(
  "logging out stops a connection that never opens",
  () => {
    stalled = true;
    return withSession(() =>
      Effect.gen(function* () {
        yield* waitFor(() => sockets.length === 1);
        authStore.logoutActive();

        yield* waitFor(
          () => registry.get(session$.connectionAtom).status === "disconnected"
        );
        assert.equal(sockets[0].readyState, 3);
      })
    );
  },
  options
);

it.effect(
  "logging out cancels a login in progress",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* authenticate();
        const attempt = yield* Effect.forkScoped(
          session.login({ host: "localhost", name: "new", password: "pw" }),
          { startImmediately: true }
        );
        yield* waitForRequest("auth_token_password");
        authStore.logoutActive();

        assert.equal(
          (yield* attempt.pipe(Fiber.join, Effect.flip))._tag,
          "RunelinkDisconnectedError"
        );
        assert.equal(
          registry.get(session$.connectionAtom).status,
          "disconnected"
        );
      })
    ),
  options
);

it.effect(
  "background syncs keep a login's connection until it finishes",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* authenticate();
        const attempt = yield* Effect.forkScoped(
          session.login({ host: "localhost", name: "new", password: "pw" }),
          { startImmediately: true }
        );
        const sent = yield* waitForRequest("auth_token_password");
        // A request, and another tab refreshing the active account's tokens
        const ping = yield* Effect.forkScoped(
          session.request({ type: "ping" }),
          { startImmediately: true }
        );
        window.localStorage.setItem(
          "runelink.demo.auth-cache",
          encodeJson({
            accounts: { "test@localhost": { refresh_token: "rotated" } },
          })
        );
        window.dispatchEvent(
          Object.assign(new Event("storage"), { key: null })
        );

        sent.socket.reply(sent, {
          type: "auth_token",
          data: {
            access_token: "new",
            token_type: "Bearer",
            expires_in: 3600,
            refresh_token: "new",
            scope: "openid",
          },
        });
        yield* Fiber.join(attempt);
        assert.equal(sockets.length, 2);
        assert.equal(sockets[1].readyState, 1);
        // The request waited for the account the login replaced.
        assert.equal(
          (yield* ping.pipe(Fiber.join, Effect.flip))._tag,
          "SessionChangedError"
        );
        assert.equal(sentIndex("ping"), -1);
      })
    ),
  options
);

it.effect(
  "a request fails if the socket drops before the session sees it",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* authenticate();
        // The SDK reports the close before its status changes, so the session
        // still looks connected.
        const fork = yield* FiberSet.makeRuntime<
          never,
          { readonly type: "pong" },
          RequestFailure
        >();
        let ping:
          Fiber.Fiber<{ readonly type: "pong" }, RequestFailure> | undefined;
        const unsubscribe = registry.subscribe(
          session$.connectionAtom,
          (state) => {
            if (state.lastError == null || state.lastError === "") return;
            unsubscribe();
            ping = fork(session.request({ type: "ping" }));
          }
        );
        sockets[0].close(4000);

        const pending = yield* waitFor(() => ping);
        assert.equal(
          (yield* pending.pipe(Fiber.join, Effect.flip))._tag,
          "RunelinkDisconnectedError"
        );
        assert.equal(sentIndex("ping"), -1);
      })
    ),
  options
);

it.effect(
  "a login keeps the presence statuses its host sent before replying",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* authenticate();
        const attempt = yield* Effect.forkScoped(
          session.login({ host: "localhost", name: "new", password: "pw" }),
          { startImmediately: true }
        );
        const sent = yield* waitForRequest("auth_token_password");
        // Hosts send these as soon as the socket authenticates.
        for (const update of [
          {
            type: "chosen_presence_status_updated",
            data: { status: "online" },
          },
          {
            type: "presence_status_updated",
            data: { user_ref: other, status: "do_not_disturb" },
          },
        ]) {
          sent.socket.receive({
            type: "update",
            data: { event_id: sent.request.request_id, update },
          });
        }
        yield* waitFor(
          () =>
            registry.get(presenceStore.presenceAtom).chosenStatus === "online"
        );
        sent.socket.reply(sent, {
          type: "auth_token",
          data: {
            access_token: "new",
            token_type: "Bearer",
            expires_in: 3600,
            refresh_token: "new",
            scope: "openid",
          },
        });
        yield* Fiber.join(attempt);
        assert.deepEqual(registry.get(presenceStore.presenceAtom), {
          chosenStatus: "online",
          statusByUserRefKey: { "other@localhost": "do_not_disturb" },
        });

        // A later socket gets them again.
        sent.socket.close(4000);
        yield* waitFor(
          () => registry.get(presenceStore.presenceAtom).chosenStatus === null
        );
      })
    ),
  options
);

const newTokens = {
  access_token: "new",
  token_type: "Bearer",
  expires_in: 3600,
  refresh_token: "new",
  scope: "openid",
};

// Starts logging in to `other` as its manager, until the client refreshes its
// saved session
const startLinkedLogin = Effect.fn("SessionTest.startLinkedLogin")(function* (
  session: (typeof RunelinkSessionModule)["RunelinkSession"]["Service"]
) {
  yield* authenticate();
  const login = yield* Effect.forkScoped(session.logInLinkedAccount(other), {
    startImmediately: true,
  });
  return { login, refresh: yield* waitForRequest("auth_token_refresh") };
});

// The active account, and the refresh token saved for `other`
function savedSessions() {
  const { config, authCache } = registry.get(authStore.authAtom);
  return [
    config.active_account,
    authCache.accounts["other@localhost"]?.refresh_token,
  ];
}

it.effect(
  "a linked account whose saved session was revoked gets a new one",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        const { login, refresh } = yield* startLinkedLogin(session);
        assert.notEqual(refresh.socket, sockets[0]);
        refresh.socket.receive({
          type: "error",
          data: {
            request_id: refresh.request.request_id,
            event_id: refresh.request.request_id,
            error: { code: "auth_error", message: "Revoked", details: null },
          },
        });

        // From the manager, who stays logged in meanwhile
        const request = yield* waitFor(() =>
          trace.find(
            (entry): entry is Sent =>
              isSent(entry) &&
              entry.request.request.type === "linked_accounts_log_in"
          )
        );
        assert.equal(request.socket, sockets[0]);
        request.socket.reply(request, {
          type: "linked_accounts_log_in",
          data: newTokens,
        });
        yield* Fiber.join(login);
        assert.deepEqual(savedSessions(), [other, "new"]);
      })
    ),
  options
);

it.effect(
  "a linked account's saved session is used while the host accepts it",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        const { login, refresh } = yield* startLinkedLogin(session);
        refresh.socket.reply(refresh, { type: "auth_token", data: newTokens });
        yield* Fiber.join(login);
        assert.deepEqual(savedSessions(), [other, "new"]);
        assert.equal(sentIndex("linked_accounts_log_in"), -1);
      })
    ),
  options
);

it.effect(
  "logging out cancels logging in to a linked account, but keeps its new token",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        const { login, refresh } = yield* startLinkedLogin(session);
        authStore.logoutActive();
        refresh.socket.reply(refresh, { type: "auth_token", data: newTokens });
        yield* Fiber.join(login);
        assert.deepEqual(savedSessions(), [account, "new"]);
      })
    ),
  options
);

it.effect(
  "a linked account removed while logging in to it stays removed",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        const { login, refresh } = yield* startLinkedLogin(session);
        authStore.removeAccount(other);
        refresh.socket.reply(refresh, { type: "auth_token", data: newTokens });
        yield* Fiber.join(login);
        assert.deepEqual(savedSessions(), [account, undefined]);
      })
    ),
  options
);

const logOut = (
  session: (typeof RunelinkSessionModule)["RunelinkSession"]["Service"]
) =>
  loginsStore
    .logOut()
    .pipe(
      Effect.provideService(session$.RunelinkSession, session),
      Effect.forkScoped({ startImmediately: true })
    );

const isLoggedIn = () =>
  "test@localhost" in registry.get(authStore.authAtom).authCache.accounts;

it.effect(
  "logging out ends the session on the host",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* authenticate();
        const attempt = yield* logOut(session);
        const list = yield* waitForRequest("login_sessions_get_all");
        const at = "2026-12-25T12:00:00Z";
        const loginSession = (n: number, current: boolean) => ({
          id: fixtures.uuid(n),
          login_kind: "password",
          name: null,
          created_at: at,
          last_used_at: at,
          expires_at: at,
          current,
        });
        list.socket.reply(list, {
          type: "login_sessions_get_all",
          data: [loginSession(1, false), loginSession(2, true)],
        });
        const end = yield* waitForRequest("login_sessions_delete");
        assert.deepEqual(end.request.request, {
          type: "login_sessions_delete",
          data: { session_id: fixtures.uuid(2) },
        });
        assert.equal(isLoggedIn(), true);
        end.socket.reply(end, { type: "login_sessions_delete" });
        yield* Fiber.join(attempt);
        assert.equal(isLoggedIn(), false);
      })
    ),
  options
);

it.effect(
  "logging out works when the connection drops meanwhile",
  () =>
    withSession((session) =>
      Effect.gen(function* () {
        yield* authenticate();
        const attempt = yield* logOut(session);
        const list = yield* waitForRequest("login_sessions_get_all");
        list.socket.close(4000);
        yield* Fiber.join(attempt);
        assert.equal(isLoggedIn(), false);
      })
    ),
  options
);
