import { useAtomValue } from "@effect/atom-react";
import { resourceKey, threadTitle } from "@runelink/sdk";
import type { ActiveMessage, Message, ServerThread } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { PostStatus } from "@/components/forums/PostCard";
import { fetchPostStarter, postStartersAtom } from "@/lib/post-starters-store";
import { connectionAtom } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { usersAtom, withoutDeletedAuthors } from "@/lib/users-store";

// A post's starter as its preview shows it, until the message loads
function previewedStarter(thread: ServerThread): ActiveMessage | null {
  const { starter_message_id: id, starter_preview: preview } = thread;
  if (id === null || preview === null || preview.deleted_at !== null) {
    return null;
  }
  const createdAt = thread.starter_created_at ?? thread.created_at;
  return {
    id,
    host: thread.host,
    // The forum's isn't known here, and nothing shown needs it
    text_channel_id: thread.text_channel_id,
    author: preview.author,
    profile: preview.profile,
    body: preview.body,
    // Previews leave them out
    attachments: [],
    reactions: null,
    reply_to: null,
    reply_preview: null,
    thread_id: thread.id,
    edited_at: null,
    created_at: createdAt,
    displayed_created_at: null,
    updated_at: createdAt,
    deleted_at: null,
  };
}

function useLoadedStarter(thread: ServerThread): Message | undefined {
  const { host, starter_message_id: id } = thread;
  const isConnected = useAtomValue(
    connectionAtom,
    (state) => state.status === "connected"
  );
  // Again on reconnecting, for an edit missed meanwhile
  useEffect(() => {
    if (!isConnected || id === null) return;
    void runPromise(
      fetchPostStarter({ host, id }).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Failed to load a post's starter", error)
        )
      )
    );
  }, [host, id, isConnected]);
  return useAtomValue(postStartersAtom, (starters) =>
    id === null ? undefined : starters[resourceKey({ host, id })]
  );
}

/** A post's title and starter message, above its replies. */
export function PostStarter({
  thread,
  renderMessage,
}: {
  thread: ServerThread;
  // One that hasn't loaded shows its preview, which can't be edited
  renderMessage: (message: ActiveMessage, isLoaded: boolean) => ReactNode;
}) {
  const loaded = useLoadedStarter(thread);
  const preview = previewedStarter(thread);
  const deletedUntilByRefKey = useAtomValue(
    usersAtom,
    (state) => state.deletedUntilByRefKey
  );
  const [starter] = withoutDeletedAuthors(
    deletedUntilByRefKey,
    preview === null ? [] : [loaded ?? preview]
  );
  return (
    <div data-post-starter className="mb-3 border-b border-border/70 pb-4">
      <div className="mx-px flex items-start justify-between gap-3 px-3 pb-3">
        <h2 className="min-w-0 text-2xl font-semibold break-words text-foreground">
          {threadTitle(thread)}
        </h2>
        <PostStatus thread={thread} className="mt-1.5 shrink-0" />
      </div>
      {starter?.deleted_at === null ? (
        renderMessage(starter, loaded !== undefined)
      ) : (
        <p className="mx-px px-3 py-1.5 pl-[64px] text-sm italic text-muted-foreground">
          Original message was deleted
        </p>
      )}
    </div>
  );
}
