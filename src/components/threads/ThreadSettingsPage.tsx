import { threadTitle } from "@runelink/sdk";
import type { ServerThread } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { Archive, ArchiveRestore, ArrowLeft, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ReactNode, SubmitEvent } from "react";
import { DeleteThreadsDialog } from "@/components/threads/DeleteThreadsDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useIsMounted } from "@/lib/use-is-mounted";
import { requestFailureMessage } from "@/lib/request-failure";
import { runPromise } from "@/lib/runtime";
import { updateThread } from "@/lib/threads-store";

type ThreadSettingsPageProps = {
  thread: ServerThread | undefined;
  // Whether the user started it or can edit its parent channel
  canManage: boolean;
  canDelete: boolean;
  // Whether it's a post, whose title can't be cleared
  isPost: boolean;
  onDone: () => void;
  onDeleted: () => void;
};

function ThreadSettingsLayout({
  title,
  noun,
  onBack,
  children,
}: {
  // None while it loads
  title?: string;
  noun: string;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-ml-2 size-9 shrink-0 rounded-full"
            onClick={onBack}
            aria-label={`Back from ${noun.toLowerCase()} settings`}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="min-w-0 truncate text-xl font-semibold text-foreground">
            <span className="font-medium text-muted-foreground">
              {noun} Settings
            </span>
            {title === undefined ? null : (
              <>
                <span className="px-2 text-muted-foreground">/</span>
                <span>{title}</span>
              </>
            )}
          </h1>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-5 sm:px-6">
        {children}
      </div>
    </section>
  );
}

export function ThreadSettingsPage({
  thread,
  canManage,
  canDelete,
  isPost,
  onDone,
  onDeleted,
}: ThreadSettingsPageProps) {
  if (!thread) {
    const noun = isPost ? "Post" : "Thread";
    return (
      <ThreadSettingsLayout noun={noun} onBack={onDone}>
        <div className="flex h-full items-center justify-center">
          <p className="text-sm text-muted-foreground">
            Loading {noun.toLowerCase()} settings...
          </p>
        </div>
      </ThreadSettingsLayout>
    );
  }
  return (
    <ThreadSettingsForm
      // A title changed elsewhere starts the form over. Archiving keeps it.
      key={thread.title ?? ""}
      thread={thread}
      canManage={canManage}
      canDelete={canDelete}
      isPost={isPost}
      onDone={onDone}
      onDeleted={onDeleted}
    />
  );
}

function ThreadSettingsForm({
  thread,
  canManage,
  canDelete,
  isPost,
  onDone,
  onDeleted,
}: ThreadSettingsPageProps & { thread: ServerThread }) {
  const noun = isPost ? "Post" : "Thread";
  const [title, setTitle] = useState(thread.title ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const isMounted = useIsMounted();
  const submittedTitle = title.trim() || null;
  const dirty = submittedTitle !== thread.title;
  // Posts keep a title
  const canSave = dirty && (!isPost || submittedTitle !== null);
  const isArchived = thread.archived_at !== null;

  async function save(
    update: Parameters<typeof updateThread>[1]
  ): Promise<void> {
    setIsSaving(true);
    setSaveError(null);
    await runPromise(
      updateThread(thread, update).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (isMounted()) setSaveError(requestFailureMessage(error));
          })
        )
      )
    ).finally(() => {
      if (isMounted()) setIsSaving(false);
    });
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || isSaving || !canSave) return;
    void save({ title: submittedTitle });
  }

  return (
    <ThreadSettingsLayout
      title={threadTitle(thread)}
      noun={noun}
      onBack={onDone}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <section>
          <h2 className="text-base font-semibold text-foreground">Overview</h2>
          <form className="mt-5 space-y-6" onSubmit={handleSubmit}>
            <div className="space-y-2">
              <Label htmlFor="thread-title">{noun} Title</Label>
              <Input
                id="thread-title"
                value={title}
                // Untitled threads show their starter message
                placeholder={threadTitle({ ...thread, title: null })}
                onChange={(event) => {
                  setTitle(event.target.value);
                }}
                disabled={!canManage || isSaving}
              />
            </div>
            {canManage ? null : (
              <p className="text-sm text-muted-foreground">
                Only its creator and server admins can edit this{" "}
                {noun.toLowerCase()}.
              </p>
            )}
            {saveError != null && saveError !== "" ? (
              <p role="alert" className="text-sm text-destructive">
                {saveError}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                disabled={!canManage || isSaving || !canSave}
              >
                {isSaving ? "Saving..." : "Save Changes"}
              </Button>
              {canManage ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSaving}
                  onClick={() => {
                    void save({ archived: !isArchived });
                  }}
                >
                  {isArchived ? (
                    <ArchiveRestore className="size-4" />
                  ) : (
                    <Archive className="size-4" />
                  )}
                  {isArchived
                    ? `Reopen ${noun}`
                    : `${isPost ? "Close" : "Archive"} ${noun}`}
                </Button>
              ) : null}
            </div>
          </form>
        </section>
        {canDelete ? (
          <section>
            <h2 className="text-base font-semibold text-destructive">
              Danger Zone
            </h2>
            <div className="mt-5 overflow-hidden rounded-2xl border border-destructive/20 bg-destructive/5">
              <div className="flex items-center justify-between gap-4 px-4 py-4 sm:px-5">
                <p className="text-sm font-medium text-destructive">
                  Delete {noun}
                </p>
                <Button
                  type="button"
                  variant="destructive"
                  className="shrink-0"
                  disabled={isSaving}
                  onClick={() => {
                    setIsDeleteOpen(true);
                  }}
                >
                  <Trash2 className="size-4" />
                  Delete {noun}
                </Button>
              </div>
            </div>
          </section>
        ) : null}
        <DeleteThreadsDialog
          threads={isDeleteOpen ? [thread] : null}
          isPost={isPost}
          onOpenChange={setIsDeleteOpen}
          onDeleted={onDeleted}
        />
      </div>
    </ThreadSettingsLayout>
  );
}
