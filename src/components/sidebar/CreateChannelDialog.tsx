import { useIsMounted } from "@/lib/use-is-mounted";
import type {
  ServerChannel,
  ServerChannelId,
  ServerChannelKind,
} from "@runelink/sdk";
import {
  FileText,
  FolderPlus,
  Hash,
  MessagesSquare,
  Volume2,
} from "lucide-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { categoryRows } from "@/lib/channel-tree";
import { cn } from "@/lib/utils";
import type { RequestEffect } from "@/lib/runelink-session";
import * as Effect from "effect/Effect";
import { requestFailureMessage } from "@/lib/request-failure";
import { runPromise } from "@/lib/runtime";

// Select values can't be null, so the server root uses a sentinel
const ROOT_VALUE = "root";

export type CreateChannelRequest = {
  kind: ServerChannelKind;
  parentChannelId: ServerChannelId | null;
};

type CreateChannelDialogProps = {
  request: CreateChannelRequest | null;
  channels: readonly ServerChannel[];
  // Whether the server's host has calls
  hasCalls: boolean;
  onOpenChange: (open: boolean) => void;
  onCreateChannel: (
    kind: ServerChannelKind,
    title: string,
    parentChannelId: ServerChannelId | null
  ) => RequestEffect<void>;
};

export function CreateChannelDialog(props: CreateChannelDialogProps) {
  return (
    <AlertDialog
      open={props.request !== null}
      onOpenChange={props.onOpenChange}
    >
      <AlertDialogContent>
        <CreateChannelDialogForm
          key={
            props.request
              ? `${props.request.kind}:${props.request.parentChannelId}`
              : "closed"
          }
          {...props}
        />
      </AlertDialogContent>
    </AlertDialog>
  );
}

const KINDS: Record<
  ServerChannelKind,
  {
    label: string;
    noun: string;
    Icon: typeof Hash;
    placeholder: string;
  }
> = {
  text: {
    label: "Text",
    noun: "Channel",
    Icon: Hash,
    placeholder: "general",
  },
  forum: {
    label: "Forum",
    noun: "Forum",
    Icon: MessagesSquare,
    placeholder: "help",
  },
  document: {
    label: "Document",
    noun: "Document",
    Icon: FileText,
    placeholder: "readme",
  },
  voice: {
    label: "Voice",
    noun: "Voice Channel",
    Icon: Volume2,
    placeholder: "lounge",
  },
  category: {
    label: "Category",
    noun: "Category",
    Icon: FolderPlus,
    placeholder: "Projects",
  },
};
const KIND_ORDER = ["text", "forum", "document", "voice", "category"] as const;

function CreateChannelDialogForm({
  request,
  channels,
  hasCalls,
  onOpenChange,
  onCreateChannel,
}: CreateChannelDialogProps) {
  const isMounted = useIsMounted();
  const [kind, setKind] = useState<ServerChannelKind>(request?.kind ?? "text");
  const [parentValue, setParentValue] = useState<string>(
    request?.parentChannelId ?? ROOT_VALUE
  );
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const categories = categoryRows(channels);
  const parentItems = [
    { value: ROOT_VALUE, label: "Server Root" },
    ...categories.map(({ channel }) => ({
      value: channel.id,
      label: channel.title,
    })),
  ];
  // The chosen parent may have been deleted while the dialog was open
  const parentChannel =
    categories.find(({ channel }) => channel.id === parentValue)?.channel ??
    null;
  const parent = parentChannel?.id ?? ROOT_VALUE;
  const { noun, placeholder } = KINDS[kind];

  async function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    const nextTitle = title.trim();
    if (!nextTitle) {
      setError(`${noun} name is required.`);
      return;
    }

    setIsCreating(true);
    setError(null);

    await runPromise(
      onCreateChannel(kind, nextTitle, parentChannel?.id ?? null).pipe(
        Effect.match({
          onSuccess: () => {
            if (isMounted()) onOpenChange(false);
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
    <form
      className="space-y-4"
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
    >
      <AlertDialogHeader className="gap-0">
        <AlertDialogTitle>Create {noun}</AlertDialogTitle>
      </AlertDialogHeader>

      <div className="grid grid-cols-2 gap-2" role="radiogroup">
        {KIND_ORDER.filter((value) => value !== "voice" || hasCalls)
          .map((value) => [value, KINDS[value]] as const)
          .map(([value, { label, Icon }]) => (
            <Button
              key={value}
              type="button"
              variant="outline"
              role="radio"
              aria-checked={kind === value}
              className={cn(
                "h-auto flex-col gap-1.5 py-2.5",
                kind === value &&
                  "border-primary bg-primary/10 dark:border-primary dark:bg-primary/10 dark:hover:bg-primary/15"
              )}
              disabled={isCreating}
              onClick={() => {
                setKind(value);
              }}
            >
              <Icon className="size-5" />
              {label}
            </Button>
          ))}
      </div>

      <div className="space-y-2">
        <Label htmlFor="channel-title">Name</Label>
        <Input
          id="channel-title"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
          placeholder={placeholder}
          disabled={isCreating}
          autoFocus
        />
      </div>

      {categories.length > 0 ? (
        <div className="space-y-2">
          <Label htmlFor="channel-parent">Location</Label>
          <Select
            items={parentItems}
            value={parent}
            onValueChange={(value) => {
              setParentValue(value ?? ROOT_VALUE);
            }}
            disabled={isCreating}
          >
            <SelectTrigger id="channel-parent" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ROOT_VALUE}>Server Root</SelectItem>
              {categories.map(({ channel, depth }) => (
                <SelectItem key={channel.id} value={channel.id}>
                  <span style={{ paddingLeft: depth * 12 }}>
                    {channel.title}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {error != null && error !== "" ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : null}

      <AlertDialogFooter>
        <AlertDialogCancel disabled={isCreating}>Cancel</AlertDialogCancel>
        <AlertDialogAction type="submit" disabled={isCreating}>
          {isCreating ? "Creating..." : `Create ${noun}`}
        </AlertDialogAction>
      </AlertDialogFooter>
    </form>
  );
}
