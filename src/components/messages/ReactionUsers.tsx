import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type { MessageRef, ReactionUsersPage } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { UserAvatar } from "@/components/members/UserAvatar";
import { UserLabel } from "@/components/members/UserLabel";
import { UserNames } from "@/components/members/UserNames";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { sameUserRef } from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import {
  fetchReactionUsers,
  reactionLabel,
  reactionsAtom,
} from "@/lib/reactions-store";
import { userRefKey } from "@/lib/runelink-store-utils";
import { runOrToast } from "@/lib/toast-failure";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";

const MAX_NAMES = 10;

/**
 * Who reacted to a message with an emoji. The first page loads again as
 * reactions change, until another is loaded, so that a long list stays as it is
 * while someone reads it.
 */
function useReactionUsers(messageRef: MessageRef, emoji: string) {
  const messageKey = resourceKey(messageRef);
  const updatedAt = useAtomValue(
    reactionsAtom,
    (state) => state[messageKey]?.updated_at
  );
  const [pages, setPages] = useState<readonly ReactionUsersPage[]>([]);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const error = useLoadWhileConnected(
    () =>
      pages.length > 1
        ? Effect.void
        : fetchReactionUsers(messageRef, emoji, null).pipe(
            Effect.flatMap((first) =>
              Effect.sync(() => {
                setPages((current) => (current.length > 1 ? current : [first]));
              })
            )
          ),
    updatedAt
  );
  const next = pages.at(-1)?.next ?? null;

  function loadMore() {
    setIsLoadingMore(true);
    runOrToast(
      "Couldn't load reactions",
      fetchReactionUsers(messageRef, emoji, next).pipe(
        Effect.flatMap((page) =>
          Effect.sync(() => {
            setPages([...pages, page]);
          })
        ),
        Effect.ensuring(
          Effect.sync(() => {
            setIsLoadingMore(false);
          })
        )
      )
    );
  }

  return {
    users: pages.length === 0 ? null : pages.flatMap(({ users }) => users),
    hasMore: next !== null,
    // A longer list no longer loads its first page
    error: pages.length > 1 ? null : error,
    isLoadingMore,
    loadMore,
  };
}

/** The names of some who reacted, the active account first. */
export function ReactionNames({
  messageRef,
  emoji,
  count,
  isOwn,
}: {
  messageRef: MessageRef;
  emoji: string;
  count: number;
  isOwn: boolean;
}) {
  const { users, hasMore, error } = useReactionUsers(messageRef, emoji);
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  if (users === null) return error ?? "Loading…";
  const listed = [
    ...(isOwn && activeAccount ? [activeAccount] : []),
    ...users.filter((user) => !sameUserRef(user, activeAccount)),
  ];
  // Counts can still include deleted users, which lists don't
  if (listed.length === 0 && !hasMore) return "No reactions";
  const named = listed.slice(0, MAX_NAMES);
  const total = hasMore ? count : listed.length;
  return <UserNames userRefs={named} othersCount={total - named.length} />;
}

/** Everyone who reacted to a message, by emoji. */
export function ReactionsDialog({
  messageRef,
  open,
  onOpenChange,
}: {
  messageRef: MessageRef;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reactions</DialogTitle>
        </DialogHeader>
        <ReactionsByEmoji messageRef={messageRef} />
      </DialogContent>
    </Dialog>
  );
}

function ReactionsByEmoji({ messageRef }: { messageRef: MessageRef }) {
  const key = resourceKey(messageRef);
  const counts = useAtomValue(reactionsAtom, (state) => state[key]?.counts);
  // Kept from the start, as the first emoji can change
  const [chosen, setChosen] = useState(counts?.[0]?.emoji);
  const shown =
    counts?.find(({ emoji }) => emoji === chosen)?.emoji ?? counts?.[0]?.emoji;
  if (shown === undefined) return <NoReactions />;
  return (
    <>
      <ToggleGroup
        aria-label="Emoji"
        className="max-w-full flex-wrap"
        value={[shown]}
        onValueChange={([next]) => {
          if (next !== undefined) setChosen(next);
        }}
      >
        {counts?.map(({ emoji, count }) => (
          <ToggleGroupItem
            key={emoji}
            value={emoji}
            className="flex-none gap-1 tabular-nums pointer-coarse:h-8"
            aria-label={reactionLabel(emoji, count)}
          >
            {/* Hosts could send longer text */}
            <span className="max-w-24 truncate">{emoji}</span>
            {count}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ReactionUserList key={shown} messageRef={messageRef} emoji={shown} />
    </>
  );
}

function NoReactions() {
  return <p className="text-muted-foreground">No reactions</p>;
}

function ReactionUserList({
  messageRef,
  emoji,
}: {
  messageRef: MessageRef;
  emoji: string;
}) {
  const { users, hasMore, error, isLoadingMore, loadMore } = useReactionUsers(
    messageRef,
    emoji
  );
  const isLoading = isLoadingMore || (users === null && error === null);
  return (
    <div className="max-h-[50dvh] space-y-3 overflow-y-auto">
      {error === null ? null : (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {users?.length === 0 && !hasMore ? <NoReactions /> : null}
      <ul className="space-y-3">
        {users?.map((user) => (
          <li key={userRefKey(user)} className="flex items-center gap-3">
            <UserAvatar userRef={user} />
            <UserLabel userRef={user} />
          </li>
        ))}
      </ul>
      {isLoading ? (
        <LoaderCircle
          aria-label="Loading"
          className="mx-auto my-1.5 size-4 animate-spin text-muted-foreground"
        />
      ) : null}
      {hasMore && !isLoading ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mx-auto flex"
          onClick={loadMore}
        >
          Load More
        </Button>
      ) : null}
    </div>
  );
}
