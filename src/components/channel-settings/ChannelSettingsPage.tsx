import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { ServerChannel } from "@runelink/sdk";
import { ArrowLeft, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { DeleteChannelDialog } from "@/components/sidebar/DeleteChannelDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getState } from "@/lib/atom-registry";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { request } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { handleRunelinkUpdate } from "@/lib/runelink-updates";
import type { RequestEffect } from "@/lib/runelink-session";
import * as Effect from "effect/Effect";
import { requestFailureMessage } from "@/lib/request-failure";
import { ChannelThreadsTable } from "@/components/threads/ChannelThreadsTable";
import type { AppRoute } from "@/lib/app-route";

type ChannelSettingsPageProps = {
  channel: ServerChannel | null;
  canManage: boolean;
  isLoading: boolean;
  error: string | null;
  onDone: () => void;
  onDeleteChannel: (channel: ServerChannel) => RequestEffect<void>;
  onOpenRoute: (route: AppRoute) => void;
};

export function ChannelSettingsPage({
  channel,
  canManage,
  isLoading,
  error,
  onDone,
  onDeleteChannel,
  onOpenRoute,
}: ChannelSettingsPageProps) {
  if (channel) {
    return (
      <ChannelSettingsForm
        channel={channel}
        canManage={canManage}
        onDone={onDone}
        onDeleteChannel={onDeleteChannel}
        onOpenRoute={onOpenRoute}
      />
    );
  }
  return (
    <ChannelSettingsLayout channel={channel} onBack={onDone}>
      <div className="flex h-full items-center justify-center">
        <div className="max-w-md rounded-3xl border border-border/70 bg-background/80 p-6 text-center shadow-sm">
          <h2 className="text-lg font-semibold">
            {isLoading ? "Loading Channel Settings..." : "Channel Unavailable"}
          </h2>
          {isLoading ? null : (
            <p className="mt-2 text-sm text-muted-foreground">
              {error ?? "The selected channel or category could not be found."}
            </p>
          )}
        </div>
      </div>
    </ChannelSettingsLayout>
  );
}

function ChannelSettingsLayout({
  channel,
  onBack,
  backDisabled = false,
  children,
}: {
  channel: ServerChannel | null;
  onBack: () => void;
  backDisabled?: boolean;
  children: ReactNode;
}) {
  const noun = channel?.kind === "category" ? "Category" : "Channel";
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
            disabled={backDisabled}
            aria-label="Back from channel settings"
          >
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="min-w-0 truncate text-xl font-semibold text-foreground">
            <span className="font-medium text-muted-foreground">
              {noun} Settings
            </span>
            {channel ? (
              <>
                <span className="px-2 text-muted-foreground">/</span>
                <span>{channel.title}</span>
              </>
            ) : null}
          </h1>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-5 sm:px-6">
        {children}
      </div>
    </section>
  );
}

function normalizeDescription(value: string | null): string {
  return (value ?? "").replaceAll(/[^\S\r\n]+$/gmu, "").trim();
}

function ChannelSettingsForm({
  channel,
  canManage,
  onDone,
  onDeleteChannel,
  onOpenRoute,
}: {
  channel: ServerChannel;
  canManage: boolean;
  onDone: () => void;
  onDeleteChannel: (channel: ServerChannel) => RequestEffect<void>;
  onOpenRoute: (route: AppRoute) => void;
}) {
  const [baseline, setBaseline] = useState(channel);
  const [title, setTitle] = useState(channel.title);
  const [description, setDescription] = useState(channel.description ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isDiscardOpen, setIsDiscardOpen] = useState(false);
  const [account] = useState(() => authAtom.pipe(getState, getActiveAccount));
  const mountedRef = useRef(false);
  const noun = channel.kind === "category" ? "category" : "channel";
  const label = channel.kind === "category" ? "Category" : "Channel";
  const submittedTitle = title.trim();
  const submittedDescription = normalizeDescription(description);
  const dirty =
    submittedTitle !== baseline.title.trim() ||
    submittedDescription !== normalizeDescription(baseline.description);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function reset() {
    setBaseline(channel);
    setTitle(channel.title);
    setDescription(channel.description ?? "");
    setError(null);
    setSaved(false);
  }

  async function save(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account || !canManage || isSaving || !dirty || !submittedTitle) return;
    const active = authAtom.pipe(getState, getActiveAccount);
    if (active?.name !== account.name || active?.host !== account.host) {
      setError("The active account changed. Reopen settings to try again.");
      return;
    }
    setIsSaving(true);
    setSaved(false);
    setError(null);
    await runPromise(
      request({
        type: "channels_update",
        data: {
          channel_ref: { host: channel.host, id: channel.id },
          channel_update: {
            title: submittedTitle,
            description: submittedDescription || null,
            expected_updated_at: baseline.updated_at,
          },
        },
      }).pipe(
        Effect.match({
          onSuccess: (reply) => {
            const currentAccount = authAtom.pipe(getState, getActiveAccount);
            if (
              currentAccount?.name !== account.name ||
              currentAccount?.host !== account.host
            ) {
              return;
            }
            handleRunelinkUpdate({
              type: "channel_upserted",
              data: reply.data,
            });
            if (!mountedRef.current) return;
            setBaseline(reply.data);
            setTitle(reply.data.title);
            setDescription(reply.data.description ?? "");
            setSaved(true);
          },
          onFailure: (failure) => {
            if (mountedRef.current) setError(requestFailureMessage(failure));
          },
        })
      )
    ).finally(() => {
      if (mountedRef.current) setIsSaving(false);
    });
  }

  return (
    <ChannelSettingsLayout
      channel={channel}
      backDisabled={isSaving}
      onBack={() => {
        if (dirty) {
          setIsDiscardOpen(true);
        } else {
          onDone();
        }
      }}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <section>
          <h2 className="text-base font-semibold text-foreground">Overview</h2>
          <form
            className="mt-5 space-y-6"
            onSubmit={(event) => {
              void save(event);
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="channel-title">{label} Title</Label>
              <Input
                id="channel-title"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setSaved(false);
                }}
                disabled={!canManage || isSaving}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="channel-description">{label} Description</Label>
              <Textarea
                id="channel-description"
                value={description}
                onChange={(event) => {
                  setDescription(event.target.value);
                  setSaved(false);
                }}
                rows={6}
                className="min-h-40 resize-y field-sizing-fixed"
                disabled={!canManage || isSaving}
              />
            </div>
            {canManage ? null : (
              <p className="text-sm text-muted-foreground">
                Only server admins can edit {noun} settings.
              </p>
            )}
            {error != null && error !== "" ? (
              <p role="alert" className="text-sm text-destructive">
                {error} Your changes have been kept. Reset to load the latest
                values.
              </p>
            ) : null}
            <div className="flex items-center gap-3">
              <Button
                type="submit"
                disabled={!canManage || isSaving || !dirty || !submittedTitle}
              >
                {isSaving ? "Saving..." : "Save Changes"}
              </Button>
              {dirty || (error != null && error !== "") ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSaving}
                  onClick={reset}
                >
                  Reset
                </Button>
              ) : null}
              {saved ? (
                <p role="status" className="text-sm text-muted-foreground">
                  Changes saved.
                </p>
              ) : null}
            </div>
          </form>
        </section>
        {channel.kind === "text" ? (
          <section>
            <h2 className="text-base font-semibold text-foreground">Threads</h2>
            <div className="mt-5">
              <ChannelThreadsTable
                channel={channel}
                canManage={canManage}
                onOpenRoute={onOpenRoute}
              />
            </div>
          </section>
        ) : null}
        {canManage ? (
          <section>
            <h2 className="text-base font-semibold text-destructive">
              Danger Zone
            </h2>
            <div className="mt-5 overflow-hidden rounded-2xl border border-destructive/20 bg-destructive/5">
              <div className="flex items-center justify-between gap-4 px-4 py-4 sm:px-5">
                <p className="text-sm font-medium text-destructive">
                  Delete {label}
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
                  Delete {label}
                </Button>
              </div>
            </div>
          </section>
        ) : null}
        <DeleteChannelDialog
          channel={isDeleteOpen ? channel : null}
          onOpenChange={setIsDeleteOpen}
          onDeleteChannel={onDeleteChannel}
        />
        <AlertDialog open={isDiscardOpen} onOpenChange={setIsDiscardOpen}>
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>Unsaved Changes</AlertDialogTitle>
              <AlertDialogDescription>
                You have unsaved changes to this {noun}. Discard them and leave
                settings?
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Go Back</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={onDone}>
                Discard
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </ChannelSettingsLayout>
  );
}
