import type { DmChannel } from "@runelink/sdk";
import { AtSign, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export function dmChannelIcon(dmChannel: DmChannel): LucideIcon {
  return dmChannel.kind === "group" ? Users : AtSign;
}
