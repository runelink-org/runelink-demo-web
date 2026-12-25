import type { ServerRole, UserRef } from "@runelink/sdk";
import type { LucideIcon } from "lucide-react";
import {
  Ban,
  Ellipsis,
  MessageCircle,
  Shield,
  ShieldOff,
  Trash2,
  UserMinus,
} from "lucide-react";
import { useContext, useState } from "react";
import { toast } from "sonner";
import * as Effect from "effect/Effect";
import { IdIcon } from "@/components/icons/IdIcon";
import { UserLabel } from "@/components/members/UserLabel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAtomValue } from "@effect/atom-react";
import { accountStorageKey, sameUserRef } from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { copyToClipboard } from "@/lib/clipboard";
import { OpenDmContext } from "@/lib/open-dm-context";
import type { RequestEffect } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { toastFailure } from "@/lib/toast-failure";
import { useUserName } from "@/lib/use-user-name";
import type { useContextActionsMenu } from "@/lib/use-context-actions-menu";

// How the menu words a member's role and removal where they are
const PLACES: Record<
  "server" | "group",
  {
    adminLabel: string;
    removeLabel: string;
    RemoveIcon: LucideIcon;
    removed: (name: string) => string;
    removeFailed: (name: string) => string;
  }
> = {
  server: {
    adminLabel: "Admin",
    removeLabel: "Kick Member",
    RemoveIcon: Trash2,
    removed: (name) => `Kicked ${name} from the server.`,
    removeFailed: (name) => `Couldn't kick ${name}`,
  },
  group: {
    adminLabel: "Group Admin",
    removeLabel: "Remove from Group",
    RemoveIcon: UserMinus,
    removed: (name) => `Removed ${name} from the group.`,
    removeFailed: (name) => `Couldn't remove ${name}`,
  },
};

export type MemberActionsMenuProps = {
  contextMenu?: ReturnType<typeof useContextActionsMenu>;
  contextOnly?: boolean;
  userRef: UserRef;
  // Unknown until the members load
  role: ServerRole | undefined;
  canModerateMembers: boolean;
};

/** The menu of a server's or group's member. */
export function MemberActionsMenu({
  contextMenu,
  contextOnly = false,
  userRef,
  role,
  canModerateMembers,
  place,
  canMessage,
  canStepDown,
  onChangeRole,
  onRemove,
  onBan,
}: MemberActionsMenuProps & {
  place: "server" | "group";
  canMessage: boolean;
  // Whether the account can remove its own admin role, which the only admin
  // of a group can't
  canStepDown: boolean;
  onChangeRole: (role: ServerRole) => RequestEffect<unknown>;
  onRemove: () => RequestEffect<void>;
  // Where members can be banned
  onBan?: () => RequestEffect<void>;
}) {
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const name = useUserName(userRef);
  const openDm = useContext(OpenDmContext);
  const [isConfirmingSelfDemotion, setIsConfirmingSelfDemotion] =
    useState(false);
  const [isUpdatingRole, setIsUpdatingRole] = useState(false);
  const { adminLabel, removeLabel, RemoveIcon, removed, removeFailed } =
    PLACES[place];
  const adminNoun = adminLabel.toLowerCase();
  const isActiveAccount = sameUserRef(activeAccount, userRef);
  const canModerate = canModerateMembers && role !== undefined;
  const isSelfDemotion = isActiveAccount && role === "admin";
  const userId = accountStorageKey(userRef);

  async function handleChangeRole(nextRole: ServerRole) {
    setIsUpdatingRole(true);
    await runPromise(
      onChangeRole(nextRole).pipe(
        Effect.match({
          onSuccess: () => {
            toast.success(
              nextRole === "admin"
                ? `Promoted ${name} to ${adminNoun}.`
                : `Removed ${adminNoun} from ${name}.`
            );
            setIsConfirmingSelfDemotion(false);
          },
          onFailure: (failure) =>
            toastFailure(
              nextRole === "admin"
                ? `Couldn't promote ${name} to ${adminNoun}`
                : `Couldn't remove ${adminNoun} from ${name}`,
              failure
            ),
        })
      )
    ).finally(() => {
      setIsUpdatingRole(false);
    });
  }

  function handleRemove() {
    void runPromise(
      onRemove().pipe(
        Effect.match({
          onSuccess: () => toast.success(removed(name)),
          onFailure: (failure) => toastFailure(removeFailed(name), failure),
        })
      )
    );
  }

  return (
    <>
      <DropdownMenu {...contextMenu?.menuProps}>
        {contextOnly ? null : (
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground/55 transition hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                aria-label={`Open ${name} menu`}
              />
            }
          >
            <Ellipsis className="size-4" />
          </DropdownMenuTrigger>
        )}
        <DropdownMenuContent
          anchor={contextMenu?.anchor}
          align={contextMenu?.anchor ? "start" : "end"}
          side={contextMenu?.side ?? "bottom"}
          sideOffset={contextMenu?.anchor ? 0 : 8}
          className="w-60"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel className="px-3 py-2">
              <UserLabel userRef={userRef} />
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          {openDm && canMessage && !isActiveAccount ? (
            <DropdownMenuItem
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={() => {
                openDm(userRef);
              }}
            >
              <MessageCircle className="size-4" />
              <span className="font-medium">Message</span>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            className="cursor-pointer gap-3 rounded-xl px-3 py-2"
            onClick={() => {
              void copyToClipboard(
                userId,
                `Copied user ID: ${userId}`,
                "Failed to copy user ID."
              );
            }}
          >
            <IdIcon className="size-4" />
            <span className="font-medium">Copy User ID</span>
          </DropdownMenuItem>
          {canModerate && (!isSelfDemotion || canStepDown) ? (
            <DropdownMenuItem
              variant={role === "admin" ? "destructive" : "default"}
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={() => {
                if (isSelfDemotion) {
                  setIsConfirmingSelfDemotion(true);
                  return;
                }
                void handleChangeRole(role === "admin" ? "member" : "admin");
              }}
            >
              {role === "admin" ? (
                <ShieldOff className="size-4" />
              ) : (
                <Shield className="size-4" />
              )}
              <span className="font-medium">
                {role === "admin"
                  ? `Remove ${adminLabel}`
                  : `Promote to ${adminLabel}`}
              </span>
            </DropdownMenuItem>
          ) : null}
          {canModerate && !isActiveAccount ? (
            <DropdownMenuItem
              variant="destructive"
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={handleRemove}
            >
              <RemoveIcon className="size-4" />
              <span className="font-medium">{removeLabel}</span>
            </DropdownMenuItem>
          ) : null}
          {canModerate && !isActiveAccount && onBan ? (
            <DropdownMenuItem
              variant="destructive"
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={() => {
                void runPromise(
                  onBan().pipe(
                    Effect.match({
                      onSuccess: () => toast.success(`Banned ${name}.`),
                      onFailure: (failure) =>
                        toastFailure(`Couldn't ban ${name}`, failure),
                    })
                  )
                );
              }}
            >
              <Ban className="size-4" />
              <span className="font-medium">Ban Member</span>
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog
        open={isConfirmingSelfDemotion}
        onOpenChange={(open) => {
          if (!isUpdatingRole) {
            setIsConfirmingSelfDemotion(open);
          }
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Your {adminLabel} Role?</AlertDialogTitle>
            <AlertDialogDescription>
              You will lose access to member management for this {place} after
              demoting yourself.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={isUpdatingRole}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant="destructive"
              disabled={isUpdatingRole}
              onClick={() => {
                void handleChangeRole("member");
              }}
            >
              {isUpdatingRole ? "Removing..." : `Remove ${adminLabel}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
