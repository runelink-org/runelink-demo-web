import {
  ServerChannelIdSchema,
  TextChannelIdSchema,
  resourceKey,
  textChannelRefOf,
} from "@runelink/sdk";
import type {
  Message,
  MessagePage,
  ResourceKey,
  ServerId,
  TextChannelId,
  TextChannelRef,
  ServerWithChannels,
  UserRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { accountStorageKey } from "@/lib/account-storage";
import type { AppRoute } from "@/lib/app-route";
import { request } from "@/lib/runelink-session";

// Hints are by account, then by server key. Earlier versions keyed servers by
// ID alone, under a key without the version.
const STORAGE_KEY = "runelink.demo.channel-navigation-hints.v2";
// Text channel IDs by server channel ID, both on the server's host
const ServerHintsSchema = Schema.Record(
  ServerChannelIdSchema,
  TextChannelIdSchema
);
const HintsSchema = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, ServerHintsSchema)
);
const decodeHints = Schema.decodeUnknownOption(
  Schema.fromJsonString(HintsSchema)
);

type Hints = Record<string, (typeof HintsSchema.Type)[string]>;

const readStoredHints = Option.liftThrowable(() =>
  window.localStorage.getItem(STORAGE_KEY)
);
const saveHints = Option.liftThrowable((hints: Hints) => {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(hints));
});

function readHints(): Hints {
  return readStoredHints().pipe(
    Option.flatMap(decodeHints),
    Option.match({ onNone: () => ({}), onSome: (hints) => ({ ...hints }) })
  );
}

// Persist mappings, not content. Each fresh server snapshot replaces its hints,
// including removal of channels that were deleted or are no longer text channels.
export function rememberChannelNavigationHints(
  account: UserRef,
  servers: Record<ResourceKey<ServerId>, ServerWithChannels>
): void {
  if (Object.keys(servers).length === 0) return;
  const hints = readHints();
  const key = accountStorageKey(account);
  const previous = hints[key] ?? {};
  const next = { ...previous };
  for (const { server, channels } of Object.values(servers)) {
    next[resourceKey(server)] = Object.fromEntries(
      channels.flatMap((channel) =>
        channel.kind === "text" ? [[channel.id, channel.text_channel_id]] : []
      )
    );
  }
  if (JSON.stringify(previous) === JSON.stringify(next)) return;
  hints[key] = next;
  // Storage is optional. Ordinary metadata-first loading still works.
  saveHints(hints);
}

type NavigationPrefetch = {
  textChannelKey: ResourceKey<TextChannelId>;
  page: Fiber.Fiber<MessagePage | null>;
  updates: Message[];
};
let pending: NavigationPrefetch | null = null;

// Stops the prefetch, unless a fetch has taken it
export function cancelChannelNavigationPrefetch(): void {
  pending?.page.interruptUnsafe();
  pending = null;
}

export function cancelChannelNavigationPrefetchExceptFor(
  textChannelRef: TextChannelRef
): void {
  if (pending && pending.textChannelKey !== resourceKey(textChannelRef)) {
    cancelChannelNavigationPrefetch();
  }
}

// Requests the latest messages of the channel a new tab opens on before its
// metadata arrives, using the mappings saved by an earlier visit.
export const startChannelNavigationPrefetch = Effect.fn(
  "ChannelNavigationHints.startPrefetch"
)(function* (
  account: UserRef,
  route: AppRoute,
  cachedMessages: Record<ResourceKey<TextChannelId>, readonly Message[]> = {}
) {
  cancelChannelNavigationPrefetch();
  if (route.screen !== "channel" && route.screen !== "channel-members") return;
  const textChannelId =
    readHints()[accountStorageKey(account)]?.[resourceKey(route.serverRef)]?.[
      route.channelId
    ];
  if (textChannelId == null) return;
  const textChannelRef = { host: route.serverRef.host, id: textChannelId };
  const textChannelKey = resourceKey(textChannelRef);
  // Reconnects can rerun startup while a channel is already cached or loading.
  if (textChannelKey in cachedMessages) return;
  const page = yield* request({
    type: "messages_get_by_text_channel",
    data: { text_channel_ref: textChannelRef },
  }).pipe(
    Effect.map((reply) => reply.data),
    // Any failure falls back to an ordinary fetch.
    Effect.catchCause(() => Effect.succeed(null)),
    Effect.forkDetach({ startImmediately: true })
  );
  pending = { textChannelKey, page, updates: [] };
});

// History and live updates stay outside the message cache until a normal fetch
// supplies a text channel confirmed by fresh channel metadata. Fetches of other
// channels, such as by the sidebar, leave it for the channel it is for.
export function takeChannelNavigationPrefetch(
  textChannelRef: TextChannelRef
): Effect.Effect<{
  readonly page: MessagePage;
  readonly updates: readonly Message[];
} | null> {
  const prefetch = pending;
  if (prefetch?.textChannelKey !== resourceKey(textChannelRef)) {
    return Effect.succeed(null);
  }
  pending = null;
  return Fiber.join(prefetch.page).pipe(
    Effect.map((page) =>
      page === null ? null : { page, updates: prefetch.updates }
    )
  );
}

export function captureChannelNavigationUpdate(message: Message): void {
  if (pending?.textChannelKey === resourceKey(textChannelRefOf(message))) {
    pending.updates.push(message);
  }
}
