import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type { Document, ServerChannel } from "@runelink/sdk";
import { ArrowLeft, FileText, Pencil, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { HeaderTitleButton } from "@/components/HeaderTitleButton";
import { LatestDocument } from "@/components/documents/LatestDocument";
import { MembersButton } from "@/components/members/MembersPane";
import { EditableMessageText } from "@/components/messages/EditableMessageText";
import { MessageText } from "@/components/messages/MessageText";
import { ChannelActionsMenu } from "@/components/sidebar/ChannelActionsMenu";
import { DeleteChannelDialog } from "@/components/sidebar/DeleteChannelDialog";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  documentsAtom,
  openDocument,
  saveDocument,
} from "@/lib/documents-store";
import type { DocumentServerChannel } from "@/lib/runelink-store-utils";
import { requestFailureMessage } from "@/lib/request-failure";
import type { RequestEffect, RequestFailure } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import * as Effect from "effect/Effect";

function saveFailureMessage(failure: RequestFailure): string {
  if (failure._tag !== "RunelinkConflictError") {
    return requestFailureMessage(failure);
  }
  return "Couldn't save, since someone changed this document. Try again.";
}

/** The text of a document channel, which the server's admins can edit. */
export function DocumentPane({
  channel,
  canManage,
  onDeselectChannel,
  onEditChannel,
  onDeleteChannel,
}: {
  channel: DocumentServerChannel;
  canManage: boolean;
  onDeselectChannel: () => void;
  onEditChannel: (channel: ServerChannel) => void;
  onDeleteChannel: (channel: ServerChannel) => RequestEffect<void>;
}) {
  const isMounted = useIsMounted();
  const document = useAtomValue(
    documentsAtom,
    (documents) => documents[resourceKey(channel)] ?? null
  );
  // The version being edited, which saving replaces, and its new text
  const [edited, setEdited] = useState<Document | null>(null);
  const [draft, setDraft] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isComparing, setIsComparing] = useState(false);
  const [channelPendingDelete, setChannelPendingDelete] =
    useState<ServerChannel | null>(null);
  const channelRef = { host: channel.host, id: channel.id };
  // The channel changes along with its document
  const loadError = useLoadWhileConnected(
    () => openDocument(channelRef, channel.updated_at),
    channel.updated_at
  );

  // Someone else saved a new version since this one was opened for editing
  const isOutdated =
    edited !== null &&
    document !== null &&
    !isSaving &&
    document.updated_at !== edited.updated_at;
  const hasConflict =
    isOutdated &&
    document.body !== edited.body &&
    draft !== edited.body &&
    draft !== document.body;
  // Move on to the new version unless its text and the draft both changed
  if (isOutdated && !hasConflict) {
    setEdited(document);
    if (draft === edited.body) setDraft(document.body);
  }

  function startEditing(version: Document, body = version.body) {
    setEdited(version);
    setDraft(body);
    setSaveError(null);
    setIsComparing(false);
  }

  async function save(original: Document) {
    setIsSaving(true);
    setSaveError(null);
    await runPromise(
      saveDocument(channelRef, {
        expected_updated_at: original.updated_at,
        body: draft,
      }).pipe(
        Effect.match({
          onSuccess: () => {
            if (isMounted()) setEdited(null);
          },
          onFailure: (failure) => {
            if (isMounted()) setSaveError(saveFailureMessage(failure));
          },
        })
      )
    ).finally(() => {
      if (isMounted()) setIsSaving(false);
    });
  }

  function renderConflict() {
    if (!hasConflict) return null;
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 py-1.5 pr-1.5 pl-3 text-sm">
        <TriangleAlert className="size-4 shrink-0 text-amber-500" />
        <p role="alert" className="min-w-40 flex-1">
          Someone changed this document
        </p>
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setIsComparing(!isComparing);
            }}
          >
            {isComparing ? "Hide Latest" : "Compare"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              startEditing(document);
            }}
          >
            Use Latest
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              startEditing(document, draft);
            }}
          >
            Keep Mine
          </Button>
        </div>
      </div>
    );
  }

  function renderBody() {
    if (edited !== null) {
      const showsLatest = hasConflict && isComparing;
      return (
        <>
          {renderConflict()}
          <div className="flex min-h-40 flex-1 flex-col gap-3 @xl:flex-row">
            {showsLatest ? (
              <LatestDocument original={edited.body} latest={document.body} />
            ) : null}
            <div className="flex min-h-40 flex-1 flex-col gap-1.5">
              {showsLatest ? (
                <p className="text-sm font-medium">Yours</p>
              ) : null}
              <Textarea
                aria-label={channel.title}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                }}
                disabled={isSaving}
                autoFocus
                spellCheck={false}
                className="min-h-0 flex-1 resize-none field-sizing-fixed font-mono leading-5 md:text-[13px]"
              />
            </div>
          </div>
          {saveError === null || hasConflict ? null : (
            <p role="alert" className="text-sm text-destructive">
              {saveError}
            </p>
          )}
        </>
      );
    }
    if (document === null) {
      return loadError === null ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          Loading document...
        </p>
      ) : null;
    }
    if (document.body.trim() === "") {
      return (
        <div className="rounded-2xl border border-border/70 bg-muted/30 px-4 py-10 text-center text-sm text-muted-foreground">
          This document is empty.
        </div>
      );
    }
    return (
      // Indented to line up with the title in the header, past its icon
      <div className="text-[15px] leading-6 wrap-anywhere whitespace-pre-wrap text-foreground/90 sm:pl-7">
        {canManage ? (
          <EditableMessageText
            version={document}
            onSave={(update) => saveDocument(channelRef, update)}
          />
        ) : (
          <MessageText body={document.body} />
        )}
      </div>
    );
  }

  function renderActions() {
    if (edited !== null) {
      return (
        <>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isSaving}
            onClick={() => {
              setEdited(null);
            }}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isSaving || hasConflict}
            onClick={() => {
              void save(edited);
            }}
          >
            {isSaving ? "Saving..." : "Save"}
          </Button>
        </>
      );
    }
    return (
      <>
        {canManage ? (
          <Button
            type="button"
            size="sm"
            disabled={document === null}
            onClick={() => {
              if (document !== null) startEditing(document);
            }}
          >
            <Pencil className="size-4" />
            Edit
          </Button>
        ) : null}
        <ChannelActionsMenu
          channel={channel}
          documentText={document?.body}
          canDeleteChannel={canManage}
          // Like the button for the members beside it
          className="size-9 rounded-full text-foreground hover:bg-muted hover:text-foreground aria-expanded:bg-muted dark:hover:bg-muted/50"
          forceVisible
          onEditChannel={onEditChannel}
          onDeleteChannel={setChannelPendingDelete}
        />
      </>
    );
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="border-b border-border/70 bg-background/80 px-4 py-4 backdrop-blur sm:px-6">
        <div className="flex min-h-9 min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="-ml-2 size-9 shrink-0 rounded-full sm:hidden"
              onClick={onDeselectChannel}
              aria-label="Back to channels"
            >
              <ArrowLeft className="size-4" />
            </Button>
            <FileText className="size-5 shrink-0 text-muted-foreground" />
            <h1 className="truncate text-xl font-semibold text-foreground">
              <HeaderTitleButton
                title={channel.title}
                onClick={() => {
                  onEditChannel(channel);
                }}
              />
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {renderActions()}
            <MembersButton />
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background px-4 py-4 sm:px-6">
        <div className="@container flex min-h-0 w-full flex-1 flex-col gap-3">
          {loadError === null || edited !== null ? null : (
            <div className="rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
              {loadError}
            </div>
          )}
          {renderBody()}
        </div>
      </div>
      <UnsavedChangesDialog
        dirty={edited !== null && draft !== edited.body}
        noun="document"
      />
      <DeleteChannelDialog
        channel={channelPendingDelete}
        onOpenChange={(open) => {
          if (!open) setChannelPendingDelete(null);
        }}
        onDeleteChannel={onDeleteChannel}
      />
    </section>
  );
}
