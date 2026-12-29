import { ServerChannelIdSchema } from "@runelink/sdk";
import type { ResourceKey, ServerChannelId, ServerId } from "@runelink/sdk";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { tryGetItem, trySetItem } from "@/lib/account-storage";
import {
  appAtomRegistry,
  getState,
  setState,
  stateAtom,
} from "@/lib/atom-registry";

const STORAGE_KEY = "runelink.demo.collapsed-categories";

const CollapsedIdsByServerKeySchema = Schema.Record(
  Schema.String,
  Schema.ReadonlySet(ServerChannelIdSchema)
);
const CollapsedIdsJsonSchema = CollapsedIdsByServerKeySchema.pipe(
  Schema.toCodecJson,
  Schema.fromJsonString
);
const decodeCollapsedIds = Schema.decodeUnknownOption(CollapsedIdsJsonSchema);
const encodeCollapsedIds = Schema.encodeSync(CollapsedIdsJsonSchema);

/** Collapsed categories, whichever account is active. */
export const collapsedIdsByServerKeyAtom = stateAtom<
  typeof CollapsedIdsByServerKeySchema.Type
>({});

function loadCollapsedIds(): void {
  appAtomRegistry.set(
    collapsedIdsByServerKeyAtom,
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

export function setCollapsedIds(
  serverKey: ResourceKey<ServerId>,
  collapsedIds: ReadonlySet<ServerChannelId>
): void {
  setState(collapsedIdsByServerKeyAtom, { [serverKey]: collapsedIds });
  trySetItem(
    STORAGE_KEY,
    collapsedIdsByServerKeyAtom.pipe(getState, encodeCollapsedIds)
  );
}
