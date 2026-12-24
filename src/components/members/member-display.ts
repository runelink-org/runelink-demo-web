import type { ServerRole } from "@runelink/sdk";
import { Circle, CircleDashed } from "lucide-react";
import type { ComponentType } from "react";
import { DoNotDisturbIcon } from "@/components/members/DoNotDisturbIcon";
import type { DisplayedPresenceStatus } from "@/lib/presence-store";

// Whole characters, as a name can start with emoji
const segmenter = new Intl.Segmenter();

/** What a user's avatar shows until users have pictures. */
export function initials(name: string): string {
  return Array.from(segmenter.segment(name), ({ segment }) => segment)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export const ROLE_LABELS: Record<ServerRole, string> = {
  admin: "Admin",
  member: "Member",
};

export const ROLE_TEXT_CLASS_NAMES: Record<ServerRole, string> = {
  admin: "text-violet-700 dark:text-violet-200",
  member: "text-foreground/80",
};

export const PRESENCE_STATUS_DISPLAY: Record<
  DisplayedPresenceStatus,
  {
    label: string;
    Icon: ComponentType<{ className?: string }>;
    className: string;
  }
> = {
  online: {
    label: "Online",
    Icon: Circle,
    className: "fill-emerald-500 stroke-emerald-500",
  },
  do_not_disturb: {
    label: "Do Not Disturb",
    Icon: DoNotDisturbIcon,
    className: "fill-red-500",
  },
  invisible: {
    label: "Invisible",
    Icon: CircleDashed,
    className: "text-muted-foreground",
  },
  offline: {
    label: "Offline",
    Icon: CircleDashed,
    className: "text-muted-foreground",
  },
};
