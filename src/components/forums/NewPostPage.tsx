import type {
  MessageIdempotencyKey,
  ServerThread,
  UserRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import type { SubmitEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { newIdempotencyKey } from "@/lib/idempotency-key";
import { requestFailureMessage } from "@/lib/request-failure";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { createThread } from "@/lib/threads-store";
import { useIsMounted } from "@/lib/use-is-mounted";

/** Creates a post in a forum, opening it once created. */
export function NewPostPage({
  channel,
  activeAccount,
  onBack,
  onCreated,
}: {
  channel: ForumServerChannel;
  activeAccount: UserRef | null;
  onBack: () => void;
  onCreated: (thread: ServerThread) => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  // A retry of the same post keeps its key, so it isn't created twice
  const [attempt, setAttempt] = useState<{
    key: MessageIdempotencyKey;
    title: string;
    body: string;
  } | null>(null);
  const isMounted = useIsMounted();

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextTitle = title.trim();
    const nextBody = body.trim();
    if (nextTitle === "" || nextBody === "") {
      setError("A post needs a title and a body.");
      return;
    }
    if (activeAccount === null || isCreating) return;
    const key =
      attempt?.title === nextTitle && attempt.body === nextBody
        ? attempt.key
        : newIdempotencyKey();
    setAttempt({ key, title: nextTitle, body: nextBody });
    setIsCreating(true);
    setError(null);
    await runPromise(
      createThread(channel, {
        title: nextTitle,
        starter_message: {
          author: activeAccount,
          body: nextBody,
          idempotency_key: key,
        },
      }).pipe(
        Effect.match({
          onSuccess: ({ thread }) => {
            if (isMounted()) onCreated(thread);
          },
          onFailure: (failure) => {
            if (isMounted()) setError(requestFailureMessage(failure));
          },
        })
      )
    ).finally(() => {
      if (isMounted()) setIsCreating(false);
    });
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
        <div className="flex min-h-9 min-w-0 items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-ml-2 size-9 shrink-0 rounded-full"
            onClick={onBack}
            aria-label={`Back to ${channel.title}`}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="min-w-0 truncate text-xl font-semibold text-foreground">
            <span className="font-medium text-muted-foreground">
              {channel.title}
            </span>
            <span className="px-2 text-muted-foreground">/</span>
            <span>New Post</span>
          </h1>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-5 sm:px-6">
        <form
          className="mx-auto flex w-full max-w-3xl flex-col gap-5"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="post-title">Title</Label>
            <Input
              id="post-title"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
              }}
              disabled={isCreating}
              autoFocus
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="post-body">Body</Label>
            <Textarea
              id="post-body"
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
              }}
              disabled={isCreating}
              className="min-h-40"
            />
          </div>
          {error === null ? null : (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={isCreating}>
              {isCreating ? "Posting..." : "Post"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={isCreating}
              onClick={onBack}
            >
              Cancel
            </Button>
          </div>
        </form>
      </div>
    </section>
  );
}
