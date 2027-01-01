import { resourceKey } from "@runelink/sdk";
import type { ServerBanTarget, ServerRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import { TextInputDialog } from "@/components/TextInputDialog";
import { Button } from "@/components/ui/button";
import { enteredHost, enteredUserRef } from "@/lib/account-storage";
import { formatTimestamp } from "@/lib/format-timestamp";
import { hourCycleAtom } from "@/lib/hour-cycle";
import { userRefKey } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import {
  createBan,
  deleteBan,
  loadBans,
  serverAccessAtom,
} from "@/lib/server-access-store";
import { toastFailure } from "@/lib/toast-failure";

function targetLabel(target: ServerBanTarget): string {
  return target.user_name === undefined
    ? `Everyone on ${target.host}`
    : userRefKey({ name: target.user_name, host: target.host });
}

// A user has an @, and anything else is a host
function enteredTarget(input: string): Option.Option<ServerBanTarget> {
  const entry = input.trim();
  if (!entry.includes("@")) {
    return Option.map(enteredHost(entry), (host) => ({ host }));
  }
  return Option.map(enteredUserRef(entry), ({ name, host }) => ({
    host,
    user_name: name,
  }));
}

export function ServerBansSection({ serverRef }: { serverRef: ServerRef }) {
  const error = useLoadWhileConnected(() => loadBans(serverRef));
  const bans = useAtomValue(
    serverAccessAtom,
    (state) => state.bansByServerKey[resourceKey(serverRef)]
  );
  const hourCycle = useAtomValue(hourCycleAtom);
  const [isBanning, setIsBanning] = useState(false);

  function handleUnban(target: ServerBanTarget) {
    void runPromise(
      deleteBan(serverRef, target).pipe(
        Effect.match({
          onSuccess: () => undefined,
          onFailure: (failure) => {
            toastFailure(`Couldn't unban ${targetLabel(target)}`, failure);
          },
        })
      )
    );
  }

  return (
    <section>
      <h2 className="text-base font-semibold text-foreground">Bans</h2>
      <div className="mt-5 space-y-4">
        {bans === undefined || bans.length === 0 ? (
          <div className="rounded-2xl border border-border/70 bg-muted/30 px-4 py-6 text-center text-sm text-muted-foreground">
            {error ?? (bans === undefined ? "Loading bans..." : "No bans.")}
          </div>
        ) : (
          <ul className="divide-y divide-border/60 rounded-2xl border border-border/70 bg-background/80">
            {bans.map((ban) => (
              <li
                key={targetLabel(ban.target)}
                className="flex items-center justify-between gap-4 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {targetLabel(ban.target)}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    By {userRefKey(ban.creator)},{" "}
                    {formatTimestamp(ban.created_at, hourCycle)}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    handleUnban(ban.target);
                  }}
                >
                  Unban
                </Button>
              </li>
            ))}
          </ul>
        )}
        {error !== null && bans !== undefined && bans.length > 0 ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setIsBanning(true);
          }}
        >
          <Plus className="size-4" />
          Ban User or Host
        </Button>
      </div>

      {isBanning ? (
        <TextInputDialog
          onClose={() => {
            setIsBanning(false);
          }}
          title="Ban User or Host"
          label="User or Host"
          isIdentifier
          placeholder="user@example.com or example.com"
          submitLabel="Ban"
          pendingLabel="Banning..."
          onSubmit={(input) =>
            Option.match(enteredTarget(input), {
              onNone: () =>
                Effect.succeed("Enter a user or host, such as example.com."),
              onSome: (target) =>
                createBan(serverRef, target).pipe(Effect.as(null)),
            })
          }
        />
      ) : null}
    </section>
  );
}
