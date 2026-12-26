import type { Document, ServerChannel } from "@runelink/sdk";
import { ArrowLeft, Ellipsis, FileText, Pencil, Settings } from "lucide-react";
import { useState } from "react";
import { HeaderTitleButton } from "@/components/HeaderTitleButton";
import { MessageText } from "@/components/messages/MessageText";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import type { DocumentServerChannel } from "@/lib/runelink-store-utils";
import { requestFailureMessage } from "@/lib/request-failure";
import { request } from "@/lib/runelink-session";
import type { RequestFailure } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useLoadWhileConnected } from "@/lib/use-load-while-connected";
import * as Effect from "effect/Effect";

function saveFailureMessage(failure: RequestFailure): string {
  if (failure._tag !== "RunelinkConflictError") {
    return requestFailureMessage(failure);
  }
  return "Someone changed this document since you started editing. Copy your text, then cancel to see the latest version.";
}

/** The text of a document channel, which the server's admins can edit. */
export function DocumentPane({
  channel,
  canManage,
  onDeselectChannel,
  onEditChannel,
}: {
  channel: DocumentServerChannel;
  canManage: boolean;
  onDeselectChannel: () => void;
  onEditChannel: (channel: ServerChannel) => void;
}) {
  const isMounted = useIsMounted();
  const [document, setDocument] = useState<Document | null>(null);
  // The version being edited, which saving replaces, and its new text
  const [edited, setEdited] = useState<Document | null>(null);
  const [draft, setDraft] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const channelRef = { host: channel.host, id: channel.id };
  const load = request({
    type: "channels_get_document",
    data: { channel_ref: channelRef },
  }).pipe(
    Effect.flatMap((reply) =>
      Effect.sync(() => {
        setDocument(reply.data);
      })
    )
  );
  // The channel changes along with its document
  const loadError = useLoadWhileConnected(() => load, channel.updated_at);

  function stopEditing() {
    setEdited(null);
    setSaveError(null);
  }

  async function save(original: Document) {
    setIsSaving(true);
    setSaveError(null);
    await runPromise(
      request({
        type: "channels_update_document",
        data: {
          channel_ref: channelRef,
          document_update: {
            expected_updated_at: original.updated_at,
            body: draft,
          },
        },
      }).pipe(
        // For the user to see the latest version once they cancel
        Effect.tapErrorTag("RunelinkConflictError", () => Effect.ignore(load)),
        Effect.match({
          onSuccess: (reply) => {
            if (!isMounted()) return;
            setDocument(reply.data);
            stopEditing();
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

  function renderBody() {
    if (edited !== null) {
      return (
        <>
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
          {saveError === null ? null : (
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
      <div className="text-[15px] leading-6 wrap-anywhere whitespace-pre-wrap text-foreground/90">
        <MessageText body={document.body} />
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
            onClick={stopEditing}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isSaving}
            onClick={() => {
              void save(edited);
            }}
          >
            {isSaving ? "Saving..." : "Save"}
          </Button>
        </>
      );
    }
    if (!canManage) return null;
    return (
      <>
        <Button
          type="button"
          size="sm"
          disabled={document === null}
          onClick={() => {
            setEdited(document);
            setDraft(document?.body ?? "");
          }}
        >
          <Pencil className="size-4" />
          Edit
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-9 rounded-full"
                aria-label={`Open ${channel.title} menu`}
              />
            }
          >
            <Ellipsis className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              onClick={() => {
                onEditChannel(channel);
              }}
            >
              <Settings className="size-4" />
              <span className="font-medium">Channel Settings</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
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
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background px-4 py-4 sm:px-6">
        <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-3">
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
    </section>
  );
}
