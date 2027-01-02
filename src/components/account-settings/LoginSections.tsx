import { useAtomValue } from "@effect/atom-react";
import type {
  CreatedApiToken,
  Login,
  LoginSession,
  UserRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { Ellipsis, LogIn, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { CreateApiTokenDialog } from "@/components/account-settings/CreateApiTokenDialog";
import { CreateLinkedAccountDialog } from "@/components/account-settings/CreateLinkedAccountDialog";
import { CreatedApiTokenDialog } from "@/components/account-settings/CreatedApiTokenDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { UserActionsMenu } from "@/components/members/UserActionsMenu";
import { UserAvatar } from "@/components/members/UserAvatar";
import { UserLabel } from "@/components/members/UserLabel";
import { TextInputDialog } from "@/components/TextInputDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { appDomain } from "@/lib/app-authorization";
import { accountStorageKey } from "@/lib/account-storage";
import { authAtom, selectAccount } from "@/lib/auth-store";
import { formatTimestamp } from "@/lib/format-timestamp";
import { hourCycleAtom } from "@/lib/hour-cycle";
import type { HourCycle } from "@/lib/hour-cycle";
import {
  createPassword,
  deleteLogin,
  deleteLoginSession,
  isCurrentLogin,
  loadLogins,
  loginsAtom,
  logOut,
  renameApiToken,
} from "@/lib/logins-store";
import { logInLinkedAccount } from "@/lib/runelink-session";
import { userRefKey } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { runOrToast } from "@/lib/toast-failure";
import { confirmLeaving } from "@/lib/use-app-navigation";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import { useReturnCount } from "@/lib/use-return-count";
import { useUserName } from "@/lib/use-user-name";
import { fetchUserByRef } from "@/lib/users-store";

type LoginDialog =
  | { kind: "create-password" }
  | { kind: "create-linked-account" }
  | { kind: "create-token" }
  | { kind: "rename-token"; login: Login }
  | { kind: "delete-login"; login: Login }
  | { kind: "log-out" };

/** How the active account can log in, and the accounts it manages. */
export function LoginSections({ account }: { account: UserRef }) {
  const isMounted = useIsMounted();
  const error = useLoadWhileConnected(loadLogins, useReturnCount());
  const loaded = useAtomValue(loginsAtom, (state) => state.loaded);
  const hourCycle = useAtomValue(hourCycleAtom);
  const [dialog, setDialog] = useState<LoginDialog | null>(null);
  const [createdToken, setCreatedToken] = useState<CreatedApiToken | null>(
    null
  );
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  function closeDialog() {
    setDialog(null);
  }

  function logIn(userRef: UserRef) {
    setIsLoggingIn(true);
    runOrToast(
      "Couldn't log in",
      logInLinkedAccount(userRef).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (isMounted()) setIsLoggingIn(false);
          })
        )
      )
    );
  }

  if (loaded === null) {
    return error === null ? (
      <p className="text-sm text-muted-foreground">Loading...</p>
    ) : (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  }

  const { logins, sessions, linkedAccounts } = loaded;
  const password = logins.find((login) => login.kind === "password");
  // They are always on the same host
  const managers = logins.flatMap(({ manager_name }) =>
    manager_name === null ? [] : [{ name: manager_name, host: account.host }]
  );
  const apiTokens = logins.filter((login) => login.kind === "api_token");
  const apps = logins.filter((login) => login.kind === "app");

  function sessionDetail(session: LoginSession): string {
    const method =
      session.login_kind === "manager"
        ? `Linked account (${managers[0]?.name ?? "unknown"})`
        : "Password";
    return session.current
      ? method
      : `${method} · Logged in ${formatTimestamp(session.created_at, hourCycle)} · Last used ${formatTimestamp(session.last_used_at, hourCycle)}`;
  }

  return (
    <>
      <SettingsList
        title="Password"
        action={
          password === undefined ? (
            <OutlineButton
              onClick={() => {
                setDialog({ kind: "create-password" });
              }}
            >
              Create Password
            </OutlineButton>
          ) : null
        }
        empty={password === undefined ? "This account has no password." : null}
      >
        {password === undefined ? null : (
          <SettingsRow
            title="Password"
            detail={loginDetail(password, hourCycle)}
          >
            {/* The manager can still log in without it */}
            {managers.length === 0 ? null : (
              <OutlineButton
                onClick={() => {
                  setDialog({ kind: "delete-login", login: password });
                }}
              >
                Remove
              </OutlineButton>
            )}
          </SettingsRow>
        )}
      </SettingsList>

      {managers.length === 0 ? null : (
        <SettingsList title="Managed By" empty={null}>
          {managers.map((manager) => (
            <ManagerRow key={manager.name} manager={manager} />
          ))}
        </SettingsList>
      )}

      <SettingsList
        title="Linked Accounts"
        action={
          <OutlineButton
            onClick={() => {
              setDialog({ kind: "create-linked-account" });
            }}
          >
            Create Linked Account
          </OutlineButton>
        }
        empty={linkedAccounts.length === 0 ? "No linked accounts." : null}
      >
        {linkedAccounts.map((user) => (
          <AccountRow
            key={userRefKey(user)}
            userRef={user}
            isLoggingIn={isLoggingIn}
            onLogIn={() => {
              logIn(user);
            }}
          />
        ))}
      </SettingsList>

      <SettingsList
        title="API Tokens"
        action={
          <OutlineButton
            onClick={() => {
              setDialog({ kind: "create-token" });
            }}
          >
            Create Token
          </OutlineButton>
        }
        empty={apiTokens.length === 0 ? "No API tokens." : null}
      >
        {apiTokens.map((login) => (
          <SettingsRow
            key={login.id}
            title={login.name ?? "Unnamed token"}
            detail={loginDetail(login, hourCycle)}
          >
            <ApiTokenMenu
              name={login.name ?? "Unnamed token"}
              onRename={() => {
                setDialog({ kind: "rename-token", login });
              }}
              onRevoke={() => {
                setDialog({ kind: "delete-login", login });
              }}
            />
          </SettingsRow>
        ))}
      </SettingsList>

      <SettingsList
        title="Connected Apps"
        empty={apps.length === 0 ? "No connected apps." : null}
      >
        {apps.map((login) => (
          <SettingsRow
            key={login.id}
            title={login.name ?? "Unnamed app"}
            detail={`${appDomain(login.client_id ?? "")} · ${loginDetail(login, hourCycle)}`}
          >
            <OutlineButton
              onClick={() => {
                setDialog({ kind: "delete-login", login });
              }}
            >
              Disconnect
            </OutlineButton>
          </SettingsRow>
        ))}
      </SettingsList>

      <SettingsList
        title="Sessions"
        empty={sessions.length === 0 ? "No sessions." : null}
      >
        {sessions.map((session) => (
          <SettingsRow
            key={session.id}
            title={session.name ?? "Unnamed client"}
            badge={session.current ? "This session" : undefined}
            detail={sessionDetail(session)}
          >
            <OutlineButton
              aria-label={`Log Out ${session.name ?? "Unnamed client"}, logged in ${formatTimestamp(session.created_at, hourCycle)}`}
              onClick={() => {
                if (session.current) {
                  setDialog({ kind: "log-out" });
                  return;
                }
                runOrToast(
                  "Couldn't log out the session",
                  deleteLoginSession(session.id)
                );
              }}
            >
              Log Out
            </OutlineButton>
          </SettingsRow>
        ))}
      </SettingsList>

      {dialog?.kind === "create-password" ? (
        <TextInputDialog
          onClose={closeDialog}
          title="Create Password"
          label="Password"
          isNewPassword
          submitLabel="Create"
          pendingLabel="Creating..."
          onSubmit={(password_) =>
            createPassword(password_).pipe(Effect.as(null))
          }
        />
      ) : null}
      {dialog?.kind === "create-linked-account" ? (
        <CreateLinkedAccountDialog onClose={closeDialog} />
      ) : null}
      {dialog?.kind === "create-token" ? (
        <CreateApiTokenDialog
          onClose={closeDialog}
          onCreated={setCreatedToken}
        />
      ) : null}
      {dialog?.kind === "rename-token" ? (
        <TextInputDialog
          onClose={closeDialog}
          title="Rename Token"
          label="Name"
          isIdentifier
          initialValue={dialog.login.name ?? ""}
          submitLabel="Save"
          pendingLabel="Saving..."
          onSubmit={(name) =>
            renameApiToken(dialog.login.id, name).pipe(Effect.as(null))
          }
        />
      ) : null}
      {dialog?.kind === "delete-login" ? (
        <DeleteLoginDialog
          login={dialog.login}
          isCurrent={isCurrentLogin(dialog.login, sessions)}
          onClose={closeDialog}
        />
      ) : null}
      {dialog?.kind === "log-out" ? (
        <ConfirmDialog
          open
          onOpenChange={closeDialog}
          title="Log Out?"
          description="You are using this session now."
          confirmLabel="Log Out"
          pendingLabel="Logging out..."
          failureTitle="Couldn't log out"
          onConfirm={() =>
            Effect.sync(() => {
              confirmLeaving(() => {
                void runPromise(logOut());
              });
            })
          }
        />
      ) : null}
      {createdToken === null ? null : (
        <CreatedApiTokenDialog
          created={createdToken}
          onClose={() => {
            setCreatedToken(null);
          }}
        />
      )}
    </>
  );
}

/**
 * An account that manages the active one, which can be gone back to if it is
 * logged in here. If its session is over, the app then asks for its password.
 */
function ManagerRow({ manager }: { manager: UserRef }) {
  useLoadWhileConnected(() => Effect.asVoid(fetchUserByRef(manager)));
  const isLoggedIn = useAtomValue(
    authAtom,
    ({ authCache }) => accountStorageKey(manager) in authCache.accounts
  );
  return (
    <AccountRow
      userRef={manager}
      onLogIn={
        isLoggedIn
          ? () => {
              confirmLeaving(() => {
                selectAccount(manager);
              });
            }
          : undefined
      }
    />
  );
}

function loginDetail(login: Login, hourCycle: HourCycle): string {
  const lastUsed =
    login.last_used_at === null
      ? "Never used"
      : `Last used ${formatTimestamp(login.last_used_at, hourCycle)}`;
  return login.expires_at === null
    ? lastUsed
    : `${lastUsed} · Expires ${formatTimestamp(login.expires_at, hourCycle)}`;
}

function deleteLoginText(login: Login, isCurrent: boolean) {
  if (login.kind === "password") {
    return {
      title: "Remove Password?",
      description: `Clients that logged in with it${isCurrent ? ", including this one," : ""} will be logged out.`,
      confirmLabel: "Remove",
      pendingLabel: "Removing...",
      failureTitle: "Couldn't remove the password",
    };
  }
  if (login.kind === "app") {
    return {
      title: "Disconnect App?",
      description: `${login.name ?? "The app"} will be logged out of this account.`,
      confirmLabel: "Disconnect",
      pendingLabel: "Disconnecting...",
      failureTitle: "Couldn't disconnect the app",
    };
  }
  return {
    title: "Revoke Token?",
    description: `Clients that use ${login.name ?? "it"} will lose access.`,
    confirmLabel: "Revoke",
    pendingLabel: "Revoking...",
    failureTitle: "Couldn't revoke the token",
  };
}

function DeleteLoginDialog({
  login,
  isCurrent,
  onClose,
}: {
  login: Login;
  isCurrent: boolean;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      {...deleteLoginText(login, isCurrent)}
      open
      onOpenChange={onClose}
      onConfirm={() => deleteLogin(login)}
    />
  );
}

function ApiTokenMenu({
  name,
  onRename,
  onRevoke,
}: {
  name: string;
  onRename: () => void;
  onRevoke: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-muted-foreground"
            aria-label={`Open ${name} menu`}
          />
        }
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuItem
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={onRename}
        >
          <Pencil className="size-4" />
          <span className="font-medium">Rename</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          className="cursor-pointer gap-3 rounded-xl px-3 py-2"
          onClick={onRevoke}
        >
          <Trash2 className="size-4" />
          <span className="font-medium">Revoke</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function OutlineButton(props: {
  // Distinguishes buttons with the same text
  "aria-label"?: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return <Button type="button" variant="outline" {...props} />;
}

function SettingsList({
  title,
  action,
  empty,
  children,
}: {
  title: string;
  action?: ReactNode;
  // Shown in place of the rows, if there are none
  empty: string | null;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      <ul className="mt-3 divide-y divide-border/60 rounded-2xl border border-border/70 bg-background/80">
        {empty === null ? (
          children
        ) : (
          <li className="px-4 py-3 text-sm text-muted-foreground">{empty}</li>
        )}
      </ul>
    </section>
  );
}

function AccountRow({
  userRef,
  isLoggingIn = false,
  onLogIn,
}: {
  userRef: UserRef;
  isLoggingIn?: boolean;
  // Logs in from the name or the menu, if it's possible here
  onLogIn?: () => void;
}) {
  const contextMenu = useContextActionsMenu();
  const name = useUserName(userRef);
  return (
    <li
      {...contextMenu.targetProps}
      className="flex items-center gap-3 px-4 py-3"
    >
      <UserAvatar userRef={userRef} />
      <div className="flex min-w-0 flex-1">
        {onLogIn === undefined ? (
          <UserLabel userRef={userRef} />
        ) : (
          <button
            type="button"
            className="min-w-0 cursor-pointer rounded-sm text-left hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label={`Log in as ${name}`}
            disabled={isLoggingIn}
            onClick={onLogIn}
          >
            <UserLabel userRef={userRef} />
          </button>
        )}
      </div>
      <UserActionsMenu
        contextMenu={contextMenu}
        // Like the menus of API tokens
        triggerClassName="text-muted-foreground hover:bg-muted"
        userRef={userRef}
        canMessage
        firstItems={
          onLogIn === undefined ? null : (
            <DropdownMenuItem
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              disabled={isLoggingIn}
              onClick={onLogIn}
            >
              <LogIn className="size-4" />
              <span className="font-medium">Log In</span>
            </DropdownMenuItem>
          )
        }
      />
    </li>
  );
}

function SettingsRow({
  title,
  badge,
  detail,
  children,
}: {
  title: string;
  badge?: string;
  detail: string;
  // The row's button, if any
  children: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-medium text-foreground">
            {title}
          </p>
          {badge === undefined ? null : (
            <Badge variant="secondary">{badge}</Badge>
          )}
        </div>
        <p className="text-xs wrap-anywhere text-muted-foreground">{detail}</p>
      </div>
      {children}
    </li>
  );
}
