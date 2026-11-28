import { ChosenPresenceStatusSchema } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useAtomValue } from "@effect/atom-react";
import { PRESENCE_STATUS_DISPLAY } from "@/components/members/member-display";
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { sameUserRef } from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { presenceAtom, updateChosenPresenceStatus } from "@/lib/presence-store";
import { connectionAtom } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { toastFailure } from "@/lib/toast-failure";
import { cn } from "@/lib/utils";

const isChosenPresenceStatus = Schema.is(ChosenPresenceStatusSchema);

function chooseStatus(status: unknown): void {
  if (!isChosenPresenceStatus(status)) return;
  void runPromise(
    updateChosenPresenceStatus(status).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          toastFailure("Couldn't change your status", error);
        })
      )
    )
  );
}

// Shown once the active account's host sends its current status
export function PresenceStatusSubmenu() {
  const chosenStatus = useAtomValue(
    presenceAtom,
    (state) => state.chosenStatus
  );
  // The active account's socket, not one it is switching away from
  const connectedAccount = useAtomValue(
    connectionAtom,
    (state) => state.connectedAccount
  );
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  if (chosenStatus === null || !sameUserRef(connectedAccount, activeAccount)) {
    return null;
  }

  const current = PRESENCE_STATUS_DISPLAY[chosenStatus];
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="cursor-pointer">
        <current.Icon className={cn("size-4", current.className)} />
        {current.label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-48">
        <DropdownMenuRadioGroup
          value={chosenStatus}
          onValueChange={chooseStatus}
        >
          {ChosenPresenceStatusSchema.literals.map((status) => {
            const display = PRESENCE_STATUS_DISPLAY[status];
            return (
              <DropdownMenuRadioItem
                key={status}
                value={status}
                closeOnClick
                className="cursor-pointer"
              >
                <display.Icon className={cn("size-4", display.className)} />
                {display.label}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
