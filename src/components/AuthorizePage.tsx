import { useAtomValue } from "@effect/atom-react";
import type {
  AppAuthorizationPreview,
  AppAuthorizationRequest,
  User,
  UserRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { useId, useState } from "react";
import type { ReactNode } from "react";
import { AuthScreen } from "@/components/AuthScreen";
import { UserAvatar } from "@/components/members/UserAvatar";
import { UserLabel } from "@/components/members/UserLabel";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { accountStorageKey, sameUserRef } from "@/lib/account-storage";
import { appDomain, parseAppAuthorization } from "@/lib/app-authorization";
import type { AppAuthorizationTarget } from "@/lib/app-authorization";
import {
  authAtom,
  getActiveAccount,
  getListedAccounts,
  selectAccount,
} from "@/lib/auth-store";
import { authorizeApp, loadAppAuthorization } from "@/lib/logins-store";
import {
  cancelPendingAuthentication,
  connectionAtom,
} from "@/lib/runelink-session";
import { userRefKey } from "@/lib/runelink-store-utils";
import { runFork } from "@/lib/runtime";
import { runOrToast } from "@/lib/toast-failure";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import { cn } from "@/lib/utils";

const accountRowClass =
  "flex w-full items-center gap-3 px-4 py-3 text-left first:rounded-t-2xl last:rounded-b-2xl hover:bg-accent/50";

/** Where an app sends its user to connect it to their account. */
export function AuthorizePage({ search }: { search: string }) {
  const target = parseAppAuthorization(search);
  return target === null ? (
    <AuthorizeCard title="Can't connect the app">
      <p className="text-sm text-muted-foreground">
        The app sent an incomplete request. Try connecting it again.
      </p>
    </AuthorizeCard>
  ) : (
    <AuthorizeTarget {...target} />
  );
}

/** Picks the account on `host`, logging in if there is none. */
function AuthorizeTarget({ host, request }: AppAuthorizationTarget) {
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const accounts = useAtomValue(authAtom, getListedAccounts);
  const authByKey = useAtomValue(authAtom, (state) => state.authCache.accounts);
  const usableAccounts = accounts.filter(
    (account) =>
      account.host === host && authByKey[accountStorageKey(account)] != null
  );
  const account = usableAccounts.find((usable) =>
    sameUserRef(usable, activeAccount)
  );
  const [step, setStep] = useState<"authorize" | "choose" | "log-in">(
    "authorize"
  );

  function authorizeAs(chosen: UserRef) {
    if (!sameUserRef(chosen, activeAccount)) selectAccount(chosen);
    setStep("authorize");
  }

  if (step === "log-in" || usableAccounts.length === 0) {
    return (
      <AuthScreen
        fixedHost={host}
        canClose={usableAccounts.length > 0}
        prefillAccount={false}
        onDone={() => {
          setStep("authorize");
        }}
        onBack={() => {
          runFork(cancelPendingAuthentication);
          setStep("choose");
        }}
      />
    );
  }

  if (step === "choose" || account === undefined) {
    return (
      <AuthorizeCard title="Choose an account">
        <ul className="divide-y divide-border/60 rounded-2xl border border-border/70">
          {usableAccounts.map((usable) => (
            <li key={userRefKey(usable)}>
              <button
                type="button"
                className={accountRowClass}
                onClick={() => {
                  authorizeAs(usable);
                }}
              >
                <UserAvatar userRef={usable} />
                <UserLabel userRef={usable} />
              </button>
            </li>
          ))}
        </ul>
        <Button
          variant="outline"
          size="lg"
          onClick={() => {
            setStep("log-in");
          }}
        >
          Use Another Account
        </Button>
      </AuthorizeCard>
    );
  }

  return (
    <AuthorizeApp
      key={userRefKey(account)}
      account={account}
      request={request}
      onChangeAccount={() => {
        setStep("choose");
      }}
    />
  );
}

function AuthorizeApp({
  account,
  request,
  onChangeAccount,
}: {
  account: UserRef;
  request: AppAuthorizationRequest;
  onChangeAccount: () => void;
}) {
  const isMounted = useIsMounted();
  const optionId = useId();
  const [loaded, setLoaded] = useState<{
    preview: AppAuthorizationPreview;
    linkedAccounts: readonly User[];
  } | null>(null);
  // Linked accounts are on the same host
  const [selectedName, setSelectedName] = useState(account.name);
  const [isAuthorizing, setIsAuthorizing] = useState(false);
  const error = useLoadWhileConnected(() =>
    loadAppAuthorization(request).pipe(
      Effect.flatMap((next) =>
        Effect.sync(() => {
          setLoaded(next);
        })
      )
    )
  );
  const connectionError = useAtomValue(
    connectionAtom,
    (state) => state.incompatibleHost ?? state.lastError
  );

  if (loaded === null) {
    const message = error ?? connectionError;
    return (
      <AuthorizeCard title="Connect an app">
        {message === null ? (
          <p className="text-sm text-muted-foreground">Loading...</p>
        ) : (
          <>
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
            <Button
              variant="outline"
              size="lg"
              onClick={() => {
                window.location.reload();
              }}
            >
              Try Again
            </Button>
          </>
        )}
      </AuthorizeCard>
    );
  }

  const { preview, linkedAccounts } = loaded;

  function deny() {
    window.location.assign(preview.deny_url);
  }

  if (preview.problem !== null) {
    return (
      <AuthorizeCard title={`Can't connect ${preview.app_name}`}>
        <p role="alert" className="text-sm text-destructive">
          {preview.problem}
        </p>
        <Button variant="outline" size="lg" onClick={deny}>
          Go Back
        </Button>
      </AuthorizeCard>
    );
  }

  function authorize() {
    setIsAuthorizing(true);
    runOrToast(
      `Couldn't connect ${preview.app_name}`,
      authorizeApp(
        request,
        selectedName === account.name ? null : selectedName
      ).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            if (isMounted()) setIsAuthorizing(false);
          })
        )
      )
    );
  }

  return (
    <AuthorizeCard title={`Connect ${preview.app_name}?`}>
      <p className="text-sm text-muted-foreground">
        {/* Apps choose their names, so only the domain says who this is */}
        <span className="font-medium text-foreground">
          {appDomain(request.client_id)}
        </span>{" "}
        will have full access to the account, including its messages.
      </p>
      <RadioGroup
        aria-label="Account"
        className="grid-cols-1 gap-0 divide-y divide-border/60 rounded-2xl border border-border/70"
        value={selectedName}
        disabled={isAuthorizing}
        onValueChange={setSelectedName}
      >
        {[account, ...linkedAccounts].map((option) => (
          <label
            key={option.name}
            htmlFor={`${optionId}-${option.name}`}
            className={cn(accountRowClass, "cursor-pointer")}
          >
            <UserAvatar userRef={option} />
            <UserLabel userRef={option} />
            <RadioGroupItem
              id={`${optionId}-${option.name}`}
              value={option.name}
            />
          </label>
        ))}
      </RadioGroup>
      <Button
        variant="link"
        className="self-start px-0"
        disabled={isAuthorizing}
        onClick={onChangeAccount}
      >
        Use another account
      </Button>
      {/* Any app on the device can claim to be this one */}
      {request.redirect_uri.startsWith("https:") ? null : (
        <p className="text-sm text-muted-foreground">
          This connects an app on this device. Only allow it if you just tried
          to connect one.
        </p>
      )}
      <div className="flex gap-3">
        <Button
          variant="outline"
          size="lg"
          className="flex-1"
          disabled={isAuthorizing}
          onClick={deny}
        >
          Cancel
        </Button>
        <Button
          size="lg"
          className="flex-1"
          disabled={isAuthorizing}
          onClick={authorize}
        >
          {isAuthorizing ? "Connecting..." : "Allow"}
        </Button>
      </div>
    </AuthorizeCard>
  );
}

// Each step replaces what had focus, and its heading says what it is.
function focusElement(element: HTMLElement | null) {
  element?.focus();
}

function AuthorizeCard({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-1 justify-center overflow-y-auto px-6 py-10">
      <Card className="my-auto flex w-full max-w-md flex-col gap-5 border-border/70 bg-card/90 px-6 shadow-xl backdrop-blur">
        <h1
          key={title}
          ref={focusElement}
          tabIndex={-1}
          className="text-xl font-semibold wrap-anywhere text-foreground outline-none"
        >
          {title}
        </h1>
        {children}
      </Card>
    </div>
  );
}
