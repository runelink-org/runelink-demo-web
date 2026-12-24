import {
  CheckCircle2,
  CircleDashed,
  LoaderCircle,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
  UserCircle2,
  X,
} from "lucide-react";
import type { User, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { DeleteAccountDialog } from "@/components/DeleteAccountDialog";
import {
  initials,
  PRESENCE_STATUS_DISPLAY,
} from "@/components/members/member-display";
import { UserLabel } from "@/components/members/UserLabel";
import { usePresenceStatus } from "@/components/members/use-presence-status";
import { PresenceStatusSubmenu } from "@/components/PresenceStatusSubmenu";
import { TextInputDialog } from "@/components/TextInputDialog";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { accountStorageKey, sameUserRef } from "@/lib/account-storage";
import { useAtomValue } from "@effect/atom-react";
import {
  authAtom,
  getActiveAccount,
  getActiveAccountAuth,
  logoutActive,
  removeAccount,
  selectAccount as openAccount,
} from "@/lib/auth-store";
import { connectionAtom } from "@/lib/runelink-session";
import { userRefKey } from "@/lib/runelink-store-utils";
import { updateDisplayName, usersAtom } from "@/lib/users-store";
import { cn } from "@/lib/utils";

type ProfileSelectorProps = {
  isAuthScreenOpen: boolean;
  onManageAccounts: () => void;
  onSelectAccount: () => void;
};

const statusLabels = {
  disconnected: "Offline",
  connecting: "Connecting",
  reconnecting: "Reconnecting",
  unauthenticated: "Unauthenticated",
  authenticating: "Authenticating",
  connected: "Connected",
};

export function ProfileSelector({
  isAuthScreenOpen,
  onManageAccounts,
  onSelectAccount,
}: ProfileSelectorProps) {
  const contextMenu = useContextActionsMenu();
  const [accountPendingDelete, setAccountPendingDelete] =
    useState<UserRef | null>(null);
  const accounts = useAtomValue(authAtom, (state) => state.config.accounts);
  const accountAuthByKey = useAtomValue(
    authAtom,
    (state) => state.authCache.accounts
  );
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const activeUser = useAtomValue(usersAtom, (state) =>
    activeAccount ? state.userByRefKey[userRefKey(activeAccount)] : undefined
  );
  const [userEditing, setUserEditing] = useState<User | null>(null);
  const activeAuth = useAtomValue(authAtom, getActiveAccountAuth);
  const connectionStatus = useAtomValue(
    connectionAtom,
    (state) => state.status
  );
  const capabilityIssues = useAtomValue(
    connectionAtom,
    (state) => state.capabilityIssues
  );
  const incompatibleHost = useAtomValue(
    connectionAtom,
    (state) => state.incompatibleHost
  );
  const lastError = useAtomValue(connectionAtom, (state) => state.lastError);
  const isLimited =
    connectionStatus === "connected" && capabilityIssues.length > 0;
  function getConnectionWarning() {
    if (incompatibleHost != null && incompatibleHost !== "") {
      return {
        label: "Incompatible Host",
        detail: incompatibleHost,
        color: "text-destructive",
      };
    }
    if (isLimited) {
      return {
        label: "Connected (Limited)",
        detail: `${activeAccount?.host}: ${capabilityIssues.map((issue) => issue.message).join("; ")}`,
        color: "text-amber-500",
      };
    }
    if (
      (connectionStatus === "reconnecting" ||
        connectionStatus === "disconnected") &&
      lastError != null &&
      lastError !== ""
    ) {
      return {
        label: statusLabels[connectionStatus],
        detail: lastError,
        color: "text-amber-500",
      };
    }
    return null;
  }

  const warning = getConnectionWarning();
  const warningIcon = warning ? (
    <TriangleAlert className={warning.color} />
  ) : null;

  const activeKey = activeAccount ? accountStorageKey(activeAccount) : "";

  // Close the dialog if its account loses its session or is removed.
  if (
    accountPendingDelete &&
    accountAuthByKey[accountStorageKey(accountPendingDelete)] == null
  ) {
    setAccountPendingDelete(null);
  }

  function selectAccount(account: UserRef) {
    // The active account with a session is already open, unless the auth
    // screen is covering it, in which case selecting it returns to it.
    if (
      !isAuthScreenOpen &&
      sameUserRef(account, activeAccount) &&
      activeAuth
    ) {
      return;
    }
    onSelectAccount();
    openAccount(account);
  }

  function handleDeleteAccount(account: UserRef) {
    contextMenu.closeMenu();
    if (!sameUserRef(account, activeAccount)) {
      selectAccount(account);
    }
    // Deleting requires a session, so the confirmation is only shown once
    // the account can be used, and never twice.
    if (accountAuthByKey[accountStorageKey(account)] == null) {
      toast("Log in to delete this account.");
    } else {
      setAccountPendingDelete(account);
    }
  }

  return (
    <>
      <DropdownMenu {...contextMenu.menuProps}>
        <DropdownMenuTrigger
          {...contextMenu.targetProps}
          render={
            <Button
              variant="outline"
              className="relative size-12 rounded-2xl p-0"
              title={[
                activeAccount
                  ? `${activeAccount.name}@${activeAccount.host}`
                  : "Account",
                warning?.label,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          }
        >
          {activeAccount ? (
            <span className="text-sm font-semibold">
              {initials(activeUser?.display_name ?? activeAccount.name)}
            </span>
          ) : (
            <UserCircle2 className="size-7" />
          )}
          {warning ? (
            <span
              className={`border-background absolute top-1 right-1 size-2.5 rounded-full border-2 bg-current ${warning.color}`}
              aria-hidden
            />
          ) : null}
          {activeAccount ? (
            <AccountPresenceStatus account={activeAccount} />
          ) : null}
        </DropdownMenuTrigger>

        <DropdownMenuContent
          side="right"
          align="end"
          sideOffset={4}
          className="w-64"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel>
              {activeAccount ? (
                <UserLabel userRef={activeAccount} />
              ) : (
                "Accounts"
              )}
            </DropdownMenuLabel>

            {activeAccount ? (
              // Warnings stay readable instead of dimmed like other status text.
              <DropdownMenuItem
                disabled
                className={warning ? "data-disabled:opacity-100" : undefined}
              >
                {activeAuth ? (
                  (warningIcon ?? <CheckCircle2 />)
                ) : (
                  <CircleDashed />
                )}
                <div className="flex min-w-0 flex-col">
                  <span>
                    {activeAuth
                      ? (warning?.label ?? statusLabels[connectionStatus])
                      : "Login Required"}
                  </span>
                  {activeAuth && warning ? (
                    <span className="text-muted-foreground text-xs wrap-anywhere">
                      {warning.detail}
                    </span>
                  ) : null}
                </div>
              </DropdownMenuItem>
            ) : null}

            <PresenceStatusSubmenu />
            {activeUser ? (
              <DropdownMenuItem
                onClick={() => {
                  setUserEditing(activeUser);
                }}
              >
                <Pencil />
                Edit Display Name
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>

          <DropdownMenuSeparator />

          {accounts.length > 0 ? (
            <DropdownMenuRadioGroup value={activeKey}>
              {accounts.map((account) => {
                const key = accountStorageKey(account);
                const storedAuth = accountAuthByKey[key];
                const isActive = sameUserRef(account, activeAccount);
                const isLoggedIn =
                  isActive &&
                  connectionStatus === "connected" &&
                  Boolean(storedAuth);
                const isChecking =
                  isActive &&
                  (connectionStatus === "connecting" ||
                    connectionStatus === "authenticating" ||
                    connectionStatus === "reconnecting");

                let icon = <CircleDashed />;
                if (isActive && warning) {
                  icon = (
                    <>
                      {warningIcon}
                      <span className="sr-only">{warning.label}</span>
                    </>
                  );
                } else if (isLoggedIn) {
                  icon = <CheckCircle2 />;
                } else if (isChecking) {
                  icon = <LoaderCircle className="animate-spin" />;
                }
                return (
                  <AccountMenuItem
                    key={key}
                    account={account}
                    icon={icon}
                    onSelect={() => {
                      selectAccount(account);
                    }}
                    onRemove={() => {
                      removeAccount(account);
                    }}
                    onDelete={() => {
                      handleDeleteAccount(account);
                    }}
                  />
                );
              })}
            </DropdownMenuRadioGroup>
          ) : (
            <DropdownMenuItem disabled>No Stored Accounts Yet</DropdownMenuItem>
          )}

          <DropdownMenuSeparator />

          <DropdownMenuItem onClick={onManageAccounts}>
            <Plus />
            Add or Log In Account
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={logoutActive}
            disabled={!activeAccount || !activeAuth}
          >
            <LogOut />
            Log Out Current Account
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {userEditing ? (
        <TextInputDialog
          onClose={() => {
            setUserEditing(null);
          }}
          title="Edit Display Name"
          label="Display Name"
          initialValue={userEditing.display_name ?? ""}
          placeholder={userEditing.name}
          submitLabel="Save"
          pendingLabel="Saving..."
          onSubmit={(value) =>
            updateDisplayName(
              userEditing,
              value.trim() === "" ? null : value
            ).pipe(Effect.as(null))
          }
        />
      ) : null}
      <DeleteAccountDialog
        account={accountPendingDelete}
        onOpenChange={(open) => {
          if (!open) setAccountPendingDelete(null);
        }}
      />
    </>
  );
}

// The account's own status, in the corner like the members pane shows it
function AccountPresenceStatus({ account }: { account: UserRef }) {
  const isSupported = useAtomValue(
    connectionAtom,
    (state) =>
      !state.capabilityIssues.some(
        (issue) => issue.capability === "presence.status"
      )
  );
  const status = PRESENCE_STATUS_DISPLAY[usePresenceStatus(account)];
  if (!isSupported) return null;
  return (
    <span
      role="img"
      aria-label={status.label}
      className="bg-sidebar absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full"
    >
      <status.Icon className={cn("size-3.5", status.className)} />
    </span>
  );
}

type AccountMenuItemProps = {
  account: UserRef;
  icon: ReactNode;
  onSelect: () => void;
  onRemove: () => void;
  onDelete: () => void;
};

function AccountMenuItem({
  account,
  icon,
  onSelect,
  onRemove,
  onDelete,
}: AccountMenuItemProps) {
  const contextMenu = useContextActionsMenu();
  const isActionsOpen = contextMenu.menuProps.open;
  const label = `${account.name}@${account.host}`;

  return (
    <DropdownMenuRadioItem
      {...contextMenu.targetProps}
      value={accountStorageKey(account)}
      className={[
        "group/account hover:bg-accent hover:text-accent-foreground hover:**:text-accent-foreground",
        isActionsOpen
          ? "bg-accent text-accent-foreground **:text-accent-foreground"
          : "",
      ].join(" ")}
      onClick={(event) => {
        event.currentTarget.blur();
        onSelect();
      }}
    >
      {icon}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{account.name}</span>
        <span className="text-muted-foreground truncate text-xs">
          {account.host}
        </span>
      </div>
      <DropdownMenu {...contextMenu.menuProps}>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className={[
                "bg-accent text-accent-foreground absolute right-1 size-6 cursor-pointer items-center justify-center rounded-sm",
                isActionsOpen
                  ? "flex"
                  : "hidden group-hover/account:flex group-focus-within/account:flex",
              ].join(" ")}
              aria-label={`Account actions for ${label}`}
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.stopPropagation();
              }}
            />
          }
        >
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          anchor={contextMenu.anchor}
          side={contextMenu.anchor ? "bottom" : "right"}
          align="start"
          className="w-52"
        >
          <DropdownMenuItem
            className="whitespace-nowrap"
            onClick={(event) => {
              event.stopPropagation();
              onRemove();
            }}
          >
            <X />
            Remove Saved Account
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            className="whitespace-nowrap"
            onClick={(event) => {
              event.stopPropagation();
              onDelete();
            }}
          >
            <Trash2 />
            Delete Account...
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </DropdownMenuRadioItem>
  );
}
