import { useAtomValue } from "@effect/atom-react";
import type {
  CreatedApiToken,
  Login,
  LoginSession,
  UserRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { useState } from "react";
import type { ReactNode } from "react";
import { CreateApiTokenDialog } from "@/components/account-settings/CreateApiTokenDialog";
import { CreatedApiTokenDialog } from "@/components/account-settings/CreatedApiTokenDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { UserAvatar } from "@/components/members/UserAvatar";
import { UserLabel } from "@/components/members/UserLabel";
import { TextInputDialog } from "@/components/TextInputDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { appDomain } from "@/lib/app-authorization";
import { formatTimestamp } from "@/lib/format-timestamp";
import { hourCycleAtom } from "@/lib/hour-cycle";
import type { HourCycle } from "@/lib/hour-cycle";
import {
  createLinkedAccount,
  createPassword,
  deleteLogin,
  deleteLoginSession,
  isCurrentLogin,
  loadLogins,
  loginsAtom,
  logOut,
} from "@/lib/logins-store";
import { logInLinkedAccount } from "@/lib/runelink-session";
import { userRefKey } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { runOrToast } from "@/lib/toast-failure";
import { confirmLeaving } from "@/lib/use-app-navigation";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import { useReturnCount } from "@/lib/use-return-count";

type LoginDialog =
  | { kind: "create-password" }
  | { kind: "create-linked-account" }
  | { kind: "create-token" }
  | { kind: "delete-login"; login: Login }
  | { kind: "log-out" };

/** How the active account can log in, and the accounts it manages. */
export function LoginSections() {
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
  const manager = logins.find((login) => login.kind === "manager");
  const apiTokens = logins.filter((login) => login.kind === "api_token");
  const apps = logins.filter((login) => login.kind === "app");

  function sessionDetail(session: LoginSession): string {
    const method =
      session.login_kind === "manager"
        ? `Linked account (${manager?.manager_name ?? "unknown"})`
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
            {manager === undefined ? null : (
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
          <li
            key={userRefKey(user)}
            className="flex items-center gap-3 px-4 py-3"
          >
            <UserAvatar userRef={user} />
            <UserLabel userRef={user} />
            <OutlineButton
              disabled={isLoggingIn}
              onClick={() => {
                logIn(user);
              }}
            >
              Log in
            </OutlineButton>
          </li>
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
            <OutlineButton
              onClick={() => {
                setDialog({ kind: "delete-login", login });
              }}
            >
              Revoke
            </OutlineButton>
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
        <TextInputDialog
          onClose={closeDialog}
          title="Create Linked Account"
          label="Username"
          submitLabel="Create"
          pendingLabel="Creating..."
          onSubmit={(name) =>
            createLinkedAccount(name.trim()).pipe(Effect.as(null))
          }
        />
      ) : null}
      {dialog?.kind === "create-token" ? (
        <CreateApiTokenDialog
          onClose={closeDialog}
          onCreated={setCreatedToken}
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
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
      {children}
    </li>
  );
}
