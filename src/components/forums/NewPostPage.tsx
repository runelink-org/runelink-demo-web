import { textChannelRefOf } from "@runelink/sdk";
import type {
  MessageIdempotencyKey,
  ServerThread,
  UserRef,
} from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { ArrowLeft } from "lucide-react";
import { useRef, useState } from "react";
import type { SubmitEvent } from "react";
import { MembersButton } from "@/components/members/MembersPane";
import {
  AttachedFiles,
  AttachFilesButton,
} from "@/components/messages/AttachedFiles";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { sendWithFiles } from "@/lib/assets-store";
import { droppedFiles, takePastedFiles, withFiles } from "@/lib/file-input";
import { newIdempotencyKey } from "@/lib/idempotency-key";
import { requestFailureMessage } from "@/lib/request-failure";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { createThread } from "@/lib/threads-store";
import { confirmLeaving } from "@/lib/use-app-navigation";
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
  const [files, setFiles] = useState<readonly File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  // A retry of the same post keeps its key, so it isn't created twice
  const [attempt, setAttempt] = useState<{
    key: MessageIdempotencyKey;
    title: string;
    body: string;
    files: readonly File[];
  } | null>(null);
  const isMounted = useIsMounted();
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  function addFiles(added: readonly File[]) {
    if (added.length === 0 || isCreating) return;
    setFiles(withFiles(files, added));
    bodyRef.current?.focus();
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextTitle = title.trim();
    const nextBody = body.trim();
    if (nextTitle === "") {
      setError("Add a title.");
      return;
    }
    if (nextBody === "" && files.length === 0) {
      setError("Add a body or a file.");
      return;
    }
    if (activeAccount === null || isCreating) return;
    const key =
      attempt?.title === nextTitle &&
      attempt.body === nextBody &&
      attempt.files === files
        ? attempt.key
        : newIdempotencyKey();
    setAttempt({ key, title: nextTitle, body: nextBody, files });
    setIsCreating(true);
    setError(null);
    await runPromise(
      sendWithFiles(textChannelRefOf(channel), files, (attachments) =>
        createThread(channel, {
          title: nextTitle,
          starter_message: {
            author: activeAccount,
            body: nextBody,
            attachments,
            idempotency_key: key,
          },
        }).pipe(
          Effect.tap(({ thread }) =>
            Effect.sync(() => {
              if (isMounted()) onCreated(thread);
            })
          ),
          Effect.map((created) => created.starter_message)
        )
      ).pipe(
        Effect.catch((error_) =>
          Effect.sync(() => {
            if (isMounted()) setError(requestFailureMessage(error_));
          })
        )
      )
    ).finally(() => {
      if (isMounted()) setIsCreating(false);
    });
  }

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      onDrop={(event) => {
        addFiles(droppedFiles(event));
      }}
    >
      <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
        <div className="flex min-h-9 min-w-0 items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-ml-2 size-9 shrink-0 rounded-full"
            onClick={() => {
              confirmLeaving(onBack);
            }}
            aria-label={`Back to ${channel.title}`}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="min-w-0 flex-1 truncate text-xl font-semibold text-foreground">
            <span className="font-medium text-muted-foreground">
              {channel.title}
            </span>
            <span className="px-2 text-muted-foreground">/</span>
            <span>New Post</span>
          </h1>
          <MembersButton />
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
              ref={bodyRef}
              id="post-body"
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
              }}
              disabled={isCreating}
              className="min-h-40"
              onPaste={(event) => {
                addFiles(takePastedFiles(event));
              }}
            />
            <div className="flex items-start gap-2">
              <AttachFilesButton
                className="-ml-2 shrink-0"
                disabled={isCreating}
                isDefault
                onAttach={addFiles}
              />
              <AttachedFiles
                files={files}
                isUploading={isCreating}
                onRemove={(index) => {
                  setFiles(files.filter((_, other) => other !== index));
                  bodyRef.current?.focus();
                }}
              />
            </div>
          </div>
          {error === null ? null : (
            <p role="alert" className="text-sm break-words text-destructive">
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
              onClick={() => {
                confirmLeaving(onBack);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      </div>
      <UnsavedChangesDialog
        dirty={title !== "" || body !== "" || files.length > 0}
        noun="post"
      />
    </section>
  );
}
