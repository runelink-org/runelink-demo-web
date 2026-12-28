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

// Hints are by account, then by server key. Ones that don't decode, such as
// from earlier versions, are replaced.
const STORAGE_KEY = "runelink.demo.channel-navigation-hints.v2";
const ChannelHintSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["text", "forum"]),
    text_channel_id: TextChannelIdSchema,
  }),
  Schema.Struct({ kind: Schema.Literal("document") }),
]);
// By server channel ID, on the server's host
const ServerHintsSchema = Schema.Record(
  ServerChannelIdSchema,
  ChannelHintSchema
);
const HintsSchema = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, ServerHintsSchema)
);
const decodeHints = Schema.decodeUnknownOption(
  Schema.fromJsonString(HintsSchema)
);

type ChannelHint = typeof ChannelHintSchema.Type;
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
// including removal of channels that were deleted.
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
      channels.flatMap((channel) => {
        if (channel.kind === "category") return [];
        const { id, kind } = channel;
        const hint: ChannelHint =
          kind === "document"
            ? { kind }
            : { kind, text_channel_id: channel.text_channel_id };
        return [[id, hint]];
      })
    );
  }
  if (JSON.stringify(previous) === JSON.stringify(next)) return;
  hints[key] = next;
  // Storage is optional. Ordinary metadata-first loading still works.
  saveHints(hints);
}

/** What an earlier visit knew of the channel a route opens, if any. */
export function hintedChannel(account: UserRef, route: AppRoute) {
  if (route.screen !== "channel") return null;
  const { serverRef, channelId } = route;
  const hint =
    readHints()[accountStorageKey(account)]?.[resourceKey(serverRef)]?.[
      channelId
    ];
  return hint === undefined
    ? null
    : {
        ...hint,
        host: serverRef.host,
        id: channelId,
        server_id: serverRef.id,
      };
}

export type HintedChannel = NonNullable<ReturnType<typeof hintedChannel>>;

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
  textChannelRef: TextChannelRef,
  cachedMessages: Record<ResourceKey<TextChannelId>, readonly Message[]> = {}
) {
  cancelChannelNavigationPrefetch();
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
