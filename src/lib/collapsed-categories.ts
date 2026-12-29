import { ServerChannelIdSchema } from "@runelink/sdk";
import type { ResourceKey, ServerChannelId, ServerId } from "@runelink/sdk";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { tryGetItem, trySetItem } from "@/lib/account-storage";
import { appAtomRegistry, getState, stateAtom } from "@/lib/atom-registry";

const STORAGE_KEY = "runelink.demo.collapsed-categories";

// By server key
const CollapsedIdsSchema = Schema.Record(
  Schema.String,
  Schema.ReadonlySet(ServerChannelIdSchema)
);
const CollapsedIdsJsonSchema = CollapsedIdsSchema.pipe(
  Schema.toCodecJson,
  Schema.fromJsonString
);
const decodeCollapsedIds = Schema.decodeUnknownOption(CollapsedIdsJsonSchema);
const encodeCollapsedIds = Schema.encodeSync(CollapsedIdsJsonSchema);

const NO_COLLAPSED_IDS: ReadonlySet<ServerChannelId> = new Set();

/** The collapsed categories of each server, whichever account is active. */
export const collapsedIdsAtom = stateAtom<typeof CollapsedIdsSchema.Type>({});

function loadCollapsedIds(): void {
  appAtomRegistry.set(
    collapsedIdsAtom,
    Option.getOrElse(decodeCollapsedIds(tryGetItem(STORAGE_KEY)), () => ({}))
  );
}

/** Loads the stored categories, which other tabs can change. */
export function initializeCollapsedCategories(): void {
  loadCollapsedIds();
  window.addEventListener("storage", (event) => {
    // The key is null when all of storage is cleared
    if (event.key === STORAGE_KEY || event.key === null) loadCollapsedIds();
  });
}

export function collapsedIdsOf(
  state: typeof CollapsedIdsSchema.Type,
  serverKey: ResourceKey<ServerId> | null
): ReadonlySet<ServerChannelId> {
  return (
    (serverKey === null ? undefined : state[serverKey]) ?? NO_COLLAPSED_IDS
  );
}

export function updateCollapsedIds(
  serverKey: ResourceKey<ServerId>,
  update: (
    current: ReadonlySet<ServerChannelId>
  ) => ReadonlySet<ServerChannelId>
): void {
  const state = getState(collapsedIdsAtom);
  const previous = collapsedIdsOf(state, serverKey);
  const next = update(previous);
  if (next === previous) return;
  const nextState = { ...state, [serverKey]: next };
  appAtomRegistry.set(collapsedIdsAtom, nextState);
  trySetItem(STORAGE_KEY, encodeCollapsedIds(nextState));
}
