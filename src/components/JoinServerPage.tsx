import type { Server, ServerPreview, ServerRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { getServerMonogram } from "@/components/sidebar/server-display";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import { Button } from "@/components/ui/button";
import { requestFailureMessage } from "@/lib/request-failure";
import type { RequestEffect } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { fetchServerPreview } from "@/lib/servers-store";
import { useIsMounted } from "@/lib/use-is-mounted";

type JoinServerPageProps = {
  serverRef: ServerRef;
  inviteCode: string | undefined;
  // The server, if the user is already in it, and undefined until that is known
  joinedServer: Server | null | undefined;
  // Why that couldn't be found out
  joinedServerError: string | null;
  onBack: () => void;
  onOpenServer: () => void;
  onJoinServer: () => RequestEffect<void>;
};

/**
 * Where a server's invite links lead, and links to its pages for people who
 * aren't in it.
 */
export function JoinServerPage({
  serverRef,
  inviteCode,
  joinedServer,
  joinedServerError,
  onBack,
  onOpenServer,
  onJoinServer,
}: JoinServerPageProps) {
  const isMounted = useIsMounted();
  // Null if the user can't see the server
  const [preview, setPreview] = useState<ServerPreview | null>();
  const [joinError, setJoinError] = useState<string | null>(null);
  const [isJoining, setIsJoining] = useState(false);
  const loadError = useLoadWhileConnected(() =>
    fetchServerPreview(serverRef, inviteCode).pipe(
      Effect.catchTags({ RunelinkNotFoundError: () => Effect.succeed(null) }),
      Effect.flatMap((loaded) =>
        Effect.sync(() => {
          setPreview(loaded);
        })
      )
    )
  );
  const server = joinedServer ?? preview;

  async function handleJoin() {
    setIsJoining(true);
    setJoinError(null);
    await runPromise(
      onJoinServer().pipe(
        Effect.match({
          onSuccess: () => undefined,
          onFailure: (failure) => {
            if (!isMounted()) return;
            setJoinError(
              failure._tag === "RunelinkForbiddenError" ||
                failure._tag === "RunelinkNotFoundError"
                ? "You can't join this server. It may take another invite, or you may be banned."
                : requestFailureMessage(failure)
            );
          },
        })
      )
    ).finally(() => {
      if (isMounted()) setIsJoining(false);
    });
  }

  function renderContent() {
    if (joinedServer === undefined || server === undefined) {
      return (
        <p className="text-sm text-muted-foreground">
          {loadError ?? joinedServerError ?? "Loading server..."}
        </p>
      );
    }
    if (server === null) {
      return (
        <>
          <h1 className="text-lg font-semibold">
            {inviteCode === undefined
              ? "Server Unavailable"
              : "Invite Unavailable"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {inviteCode === undefined
              ? "It may be private, or no longer exist."
              : "It may have expired, been used, or be for someone else."}
          </p>
        </>
      );
    }
    // Joining makes them a member before the page closes
    const canJoin = joinedServer === null || isJoining;
    return (
      <>
        <div className="mx-auto flex size-16 items-center justify-center rounded-3xl border border-border/70 bg-muted/40 text-xl font-semibold">
          {getServerMonogram(server.title)}
        </div>
        <h1 className="mt-4 text-xl font-semibold break-words">
          {server.title}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">@{server.host}</p>
        {server.description !== null && server.description !== "" ? (
          <p className="mt-4 max-h-60 overflow-y-auto text-sm break-words whitespace-pre-wrap">
            {server.description}
          </p>
        ) : null}
        {joinError === null ? null : (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {joinError}
          </p>
        )}
        <Button
          type="button"
          className="mt-6 w-full"
          disabled={isJoining}
          onClick={() => {
            if (canJoin) void handleJoin();
            else onOpenServer();
          }}
        >
          {canJoin ? "Join Server" : "Open Server"}
        </Button>
      </>
    );
  }

  return (
    <section className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-y-auto bg-background p-4">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute top-4 left-2 size-9 rounded-full sm:hidden"
        onClick={onBack}
        aria-label="Back"
      >
        <ArrowLeft className="size-4" />
      </Button>
      <div className="w-full max-w-md rounded-3xl border border-border/70 bg-background/80 p-6 text-center shadow-sm">
        {renderContent()}
      </div>
    </section>
  );
}
