import { resourceKey, textChannelRefOf } from "@runelink/sdk";
import type { DmChannel, ResourceKey, TextChannelId } from "@runelink/sdk";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import messageReceivedUrl from "@/assets/message-received.wav";
import { appAtomRegistry, getState, stateAtom } from "@/lib/atom-registry";
import { dmChannelsAtom } from "@/lib/dm-channels-store";
import { messageScrollAtom } from "@/lib/message-scroll-store";
import { presenceAtom } from "@/lib/presence-store";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";

const STORAGE_KEY = "runelink.demo.message-sounds";
const VOLUME_STORAGE_KEY = "runelink.demo.message-sound-volume";
// A burst of messages plays one sound
const MIN_INTERVAL_MS = 2000;

const MessageSoundsSchema = Schema.Literals(["all", "dms", "off"]);
type MessageSounds = typeof MessageSoundsSchema.Type;
const decodeMessageSounds = Schema.decodeUnknownOption(MessageSoundsSchema);
const decodeVolume = Schema.decodeUnknownOption(
  Schema.FiniteFromString.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
);

export const messageSoundsAtom = stateAtom<MessageSounds>("dms");
/**
 * From 0 (silent) to 1 (the file's level). The default of 0.5 is a typical
 * level for chat apps' notification sounds.
 */
export const messageSoundVolumeAtom = stateAtom(0.5);

function loadSettings(): void {
  appAtomRegistry.set(
    messageSoundsAtom,
    Option.getOrElse(
      decodeMessageSounds(window.localStorage.getItem(STORAGE_KEY)),
      () => "dms" as const
    )
  );
  appAtomRegistry.set(
    messageSoundVolumeAtom,
    Option.getOrElse(
      decodeVolume(window.localStorage.getItem(VOLUME_STORAGE_KEY)),
      () => 0.5
    )
  );
}

export function setMessageSounds(messageSounds: MessageSounds): void {
  appAtomRegistry.set(messageSoundsAtom, messageSounds);
  window.localStorage.setItem(STORAGE_KEY, messageSounds);
}

export function setMessageSoundVolume(volume: number): void {
  appAtomRegistry.set(messageSoundVolumeAtom, volume);
  window.localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
}

let audio: HTMLAudioElement | null = null;
let openTextChannelKey: ResourceKey<TextChannelId> | null = null;
let lastPlayedAt = -Infinity;
// DMs someone just started, which aren't listed yet
const newDmTextChannelKeys = new Set<ResourceKey<TextChannelId>>();
bindStoreToActiveAccount(() => {
  newDmTextChannelKeys.clear();
});

/** Loads the sound and its settings, which other tabs can change. */
export function initializeMessageSound(): void {
  loadSettings();
  window.addEventListener("storage", loadSettings);

  audio = new Audio(messageReceivedUrl);
  // Safari only plays an element outside of a user's action once one has
  // loaded or played it
  const unlock = () => {
    audio?.load();
    document.removeEventListener("click", unlock, true);
    document.removeEventListener("keydown", unlock, true);
  };
  document.addEventListener("click", unlock, true);
  document.addEventListener("keydown", unlock, true);
}

/** Notes a DM that someone just started, before it's listed. */
export function noteNewDmChannel(dmChannel: DmChannel): void {
  newDmTextChannelKeys.add(resourceKey(textChannelRefOf(dmChannel)));
}

/** Notes which text channel's messages are showing, if any. */
export function setOpenTextChannel(
  textChannelKey: ResourceKey<TextChannelId> | null
): void {
  openTextChannelKey = textChannelKey;
}

/** Whether a text channel's messages are showing. */
export function isOpenTextChannel(
  textChannelKey: ResourceKey<TextChannelId>
): boolean {
  return textChannelKey === openTextChannelKey;
}

// Whether the reader is at a text channel's newest messages, so they see new
// ones arrive
function isFollowing(textChannelKey: ResourceKey<TextChannelId>): boolean {
  return (
    isOpenTextChannel(textChannelKey) &&
    getState(messageScrollAtom)[textChannelKey] == null &&
    document.hasFocus()
  );
}

/** Whether a text channel is a DM's, listed or just started. */
export function isDm(textChannelKey: ResourceKey<TextChannelId>): boolean {
  return (
    newDmTextChannelKeys.has(textChannelKey) ||
    getState(dmChannelsAtom).memberships?.some(
      ({ dm_channel: dmChannel }) =>
        resourceKey(textChannelRefOf(dmChannel)) === textChannelKey
    ) === true
  );
}

/** Plays the sound for a new message from someone else, if it should. */
export function playMessageSound(
  textChannelKey: ResourceKey<TextChannelId>
): void {
  const messageSounds = getState(messageSoundsAtom);
  const { chosenStatus } = getState(presenceAtom);
  if (
    messageSounds === "off" ||
    // Silent until the host says whether the user is in Do Not Disturb
    chosenStatus === null ||
    chosenStatus === "do_not_disturb" ||
    (messageSounds === "dms" && !isDm(textChannelKey)) ||
    isFollowing(textChannelKey)
  ) {
    return;
  }
  const now = performance.now();
  if (now - lastPlayedAt < MIN_INTERVAL_MS) return;
  lastPlayedAt = now;
  previewMessageSound();
}

/** Plays the sound at the chosen volume, whatever the other settings. */
export function previewMessageSound(): void {
  if (audio === null) return;
  // Try again if the sound failed to download
  if (audio.error != null) audio.load();
  audio.volume = getState(messageSoundVolumeAtom);
  audio.currentTime = 0;
  // Browsers block audio until the user interacts with the page
  audio.play().catch(() => undefined);
}
