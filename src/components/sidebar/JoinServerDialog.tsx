import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type { Host, Server, ServerPreview, ServerRef } from "@runelink/sdk";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { ArrowRight, Check, ChevronDown, Globe, Lock, X } from "lucide-react";
import { useState } from "react";
import { HighlightedText } from "@/components/HighlightedText";
import { SearchInput } from "@/components/SearchInput";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { enteredHost } from "@/lib/account-storage";
import { authAtom } from "@/lib/auth-store";
import { requestFailureMessage } from "@/lib/request-failure";
import type { RequestEffect } from "@/lib/runelink-session";
import { sameResource } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { rangeOf } from "@/lib/text-range";
import type { TextRange } from "@/lib/text-range";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import { getServerMonogram } from "./server-display";

// How much of a description surely shows, in characters
const SHOWN_DESCRIPTION_LENGTH = 80;
// How much of it to show before a match that is past that
const MATCH_CONTEXT_LENGTH = 48;

// Those the user is invited to first, then by title
const LIST_ORDER = Order.combine(
  Order.mapInput(Order.Boolean, (server: ServerPreview) => !server.invited),
  Order.make<ServerPreview>((a, b) =>
    Order.Number(a.title.localeCompare(b.title), 0)
  )
);

type JoinServerDialogProps = {
  open: boolean;
  activeHost: Host;
  joinedServers: readonly Server[];
  onOpenChange: (open: boolean) => void;
  onSearchServers: (host: Host) => RequestEffect<readonly ServerPreview[]>;
  onJoinServer: (serverRef: ServerRef) => RequestEffect<void>;
  onSelectServer: (serverRef: ServerRef) => void;
};

export function JoinServerDialog(props: JoinServerDialogProps) {
  return (
    <AlertDialog open={props.open} onOpenChange={props.onOpenChange}>
      <AlertDialogContent className="max-w-[calc(100%-2rem)]! gap-3 sm:max-w-lg!">
        <JoinServerForm key={props.activeHost} {...props} />
      </AlertDialogContent>
    </AlertDialog>
  );
}

function JoinServerForm({
  activeHost,
  joinedServers,
  onOpenChange,
  onSearchServers,
  onJoinServer,
  onSelectServer,
}: JoinServerDialogProps) {
  const isMounted = useIsMounted();
  const [host, setHost] = useState(activeHost);
  // How often the user retried loading servers, to load them anew
  const [retries, setRetries] = useState(0);
  const [joiningServer, setJoiningServer] = useState<ServerRef | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const accounts = useAtomValue(authAtom, (state) => state.config.accounts);
  const otherHosts = [...accounts, ...joinedServers, { host }].map(
    (known) => known.host
  );
  const knownHosts = [
    ...new Set([activeHost, ...Arr.sort(otherHosts, Order.String)]),
  ];

  async function handleJoin(server: ServerRef) {
    setJoiningServer(server);
    setJoinError(null);
    await runPromise(
      onJoinServer(server).pipe(
        Effect.match({
          onSuccess: () => {
            if (isMounted()) onOpenChange(false);
          },
          onFailure: (failure) => {
            if (isMounted()) setJoinError(requestFailureMessage(failure));
          },
        })
      )
    ).finally(() => {
      if (isMounted()) setJoiningServer(null);
    });
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <AlertDialogTitle>Join Server</AlertDialogTitle>
        <AlertDialogCancel
          variant="ghost"
          size="icon-sm"
          aria-label="Close"
          disabled={joiningServer !== null}
        >
          <X />
        </AlertDialogCancel>
      </div>
      <div className="flex min-w-0 gap-2 max-sm:flex-col">
        <SearchInput
          aria-label="Search servers"
          placeholder="Search servers"
          autoFocus
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          className="min-w-0 sm:flex-1"
        />
        <HostPicker
          host={host}
          knownHosts={knownHosts}
          disabled={joiningServer !== null}
          onChange={(picked) => {
            setHost(picked);
            setJoinError(null);
          }}
        />
      </div>
      <ServerList
        key={`${host}:${retries}`}
        host={host}
        query={query.trim()}
        joinedServers={joinedServers}
        joiningServer={joiningServer}
        onSearchServers={onSearchServers}
        onRetry={() => {
          setRetries(retries + 1);
        }}
        onJoin={(server) => {
          void handleJoin(server);
        }}
        onOpen={(server) => {
          onOpenChange(false);
          onSelectServer({ host: server.host, id: server.id });
        }}
      />
      {joinError === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {joinError}
        </p>
      )}
    </>
  );
}

function HostPicker({
  host,
  knownHosts,
  disabled,
  onChange,
}: {
  host: Host;
  knownHosts: readonly Host[];
  disabled: boolean;
  onChange: (host: Host) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  function changeOpen(open: boolean) {
    setIsOpen(open);
    setInput("");
    setError(null);
  }

  function pick(picked: Host) {
    onChange(picked);
    changeOpen(false);
  }

  return (
    <Popover open={isOpen} onOpenChange={changeOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            className="justify-between font-normal sm:max-w-48"
            disabled={disabled}
            aria-label={`Host: ${host}`}
          />
        }
      >
        <Globe className="text-muted-foreground" />
        <span className="min-w-0 truncate max-sm:mr-auto">{host}</span>
        <ChevronDown className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent aria-label="Host" align="end" className="gap-1.5 p-1.5">
        {/* The padding leaves room for focus rings */}
        <div className="-m-1 max-h-48 overflow-y-auto p-1">
          {knownHosts.map((known) => (
            <Button
              key={known}
              type="button"
              variant="ghost"
              className="w-full justify-between font-normal"
              aria-pressed={known === host}
              onClick={() => {
                pick(known);
              }}
            >
              <span className="min-w-0 truncate">{known}</span>
              {known === host ? <Check /> : null}
            </Button>
          ))}
        </div>
        <form
          className="border-t pt-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            Option.match(enteredHost(input), {
              onNone: () => {
                setError("Enter a host name, such as runelink.chat.");
              },
              onSome: pick,
            });
          }}
        >
          <div className="flex gap-1.5">
            <Input
              aria-label="Other host"
              aria-invalid={error !== null}
              placeholder="Other host"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                setError(null);
              }}
            />
            <Button
              type="submit"
              variant="outline"
              size="icon"
              aria-label="Show servers"
            >
              <ArrowRight />
            </Button>
          </div>
          {error === null ? null : (
            <p role="alert" className="mt-1.5 text-xs text-destructive">
              {error}
            </p>
          )}
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** The servers on a host that match a query, those by title first. */
function ServerList({
  host,
  query,
  joinedServers,
  joiningServer,
  onSearchServers,
  onRetry,
  onJoin,
  onOpen,
}: {
  host: Host;
  query: string;
  joinedServers: readonly Server[];
  joiningServer: ServerRef | null;
  onSearchServers: JoinServerDialogProps["onSearchServers"];
  onRetry: () => void;
  onJoin: (server: ServerPreview) => void;
  onOpen: (server: ServerPreview) => void;
}) {
  const [servers, setServers] = useState<readonly ServerPreview[] | null>(null);
  const loadError = useLoadWhileConnected(() =>
    onSearchServers(host).pipe(
      Effect.flatMap((loaded) =>
        Effect.sync(() => {
          setServers(Arr.sort(loaded, LIST_ORDER));
        })
      )
    )
  );

  const matches = (servers ?? []).map((server) => ({
    server,
    title: query === "" ? null : rangeOf(server.title, query),
    description: query === "" ? null : rangeOf(server.description ?? "", query),
  }));
  const results = [
    ...matches.filter(({ title }) => query === "" || title !== null),
    ...matches.filter(
      ({ title, description }) => title === null && description !== null
    ),
  ];

  function renderAction(server: ServerPreview) {
    const isJoining = sameResource(joiningServer, server);
    // Joining makes them a member before the dialog closes
    if (
      !isJoining &&
      joinedServers.some((joined) => sameResource(joined, server))
    ) {
      return (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`Open ${server.title}`}
          onClick={() => {
            onOpen(server);
          }}
        >
          Open
        </Button>
      );
    }
    if (server.visibility === "private" && !server.invited) {
      return (
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3" />
          Invite only
        </span>
      );
    }
    return (
      <Button
        type="button"
        size="sm"
        aria-label={`Join ${server.title}`}
        disabled={joiningServer !== null}
        // So that keyboard focus isn't lost while joining
        focusableWhenDisabled
        className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
        onClick={() => {
          onJoin(server);
        }}
      >
        {isJoining ? "Joining..." : "Join"}
      </Button>
    );
  }

  function emptyMessage() {
    if (servers === null) return loadError ?? "Loading servers...";
    return query === ""
      ? "This host has no servers to show."
      : "No servers match your search.";
  }

  return (
    <div className="-mx-2 h-96 max-h-[50dvh] overflow-y-auto">
      {results.length === 0 ? (
        <div className="px-2 py-10 text-center text-sm text-muted-foreground">
          <p role="status">{emptyMessage()}</p>
          {servers === null && loadError !== null ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={onRetry}
            >
              Try Again
            </Button>
          ) : null}
        </div>
      ) : null}
      <ul>
        {results.map(({ server, title, description }) => (
          <li
            key={resourceKey(server)}
            className="flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-muted/50"
          >
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-sm font-semibold">
              {getServerMonogram(server.title)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="line-clamp-2 text-sm font-medium break-words">
                  <HighlightedText text={server.title} range={title} />
                </p>
                {server.invited ? (
                  <Badge variant="secondary">Invited</Badge>
                ) : null}
              </div>
              {server.description === null ||
              server.description === "" ? null : (
                <p className="mt-0.5 line-clamp-3 text-xs break-words text-muted-foreground sm:line-clamp-2">
                  <HighlightedText
                    {...descriptionPreview(server.description, description)}
                  />
                </p>
              )}
            </div>
            {renderAction(server)}
          </li>
        ))}
      </ul>
    </div>
  );
}

// A description from its start, or from shortly before a match that wouldn't
// show then
function descriptionPreview(
  text: string,
  match: TextRange | null
): { text: string; range: TextRange | null } {
  const from = (match?.start ?? 0) - MATCH_CONTEXT_LENGTH;
  if (match === null || match.end <= SHOWN_DESCRIPTION_LENGTH || from <= 0) {
    return { text, range: match };
  }
  // At the next word, or right there in text without spaces
  const start = from + text.slice(from, match.start).search(/\s/u) + 1;
  return {
    text: `…${text.slice(start)}`,
    range: { start: match.start - start + 1, end: match.end - start + 1 },
  };
}
