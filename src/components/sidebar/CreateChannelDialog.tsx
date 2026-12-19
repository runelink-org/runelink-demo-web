import { useIsMounted } from "@/lib/use-is-mounted";
import type {
  ServerChannel,
  ServerChannelId,
  ServerChannelKind,
} from "@runelink/sdk";
import { FolderPlus, Hash, MessagesSquare } from "lucide-react";
import { useState } from "react";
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
  serverTitle: string | null;
  channels: readonly ServerChannel[];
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
    Icon: typeof Hash;
    placeholder: string;
    describe: (serverTitle: string) => string;
  }
> = {
  text: {
    label: "Text",
    Icon: Hash,
    placeholder: "general",
    describe: (serverTitle) => `Add a text channel to ${serverTitle}.`,
  },
  forum: {
    label: "Forum",
    Icon: MessagesSquare,
    placeholder: "help",
    describe: (serverTitle) =>
      `Add a forum to ${serverTitle}, where each post has its own replies.`,
  },
  category: {
    label: "Category",
    Icon: FolderPlus,
    placeholder: "Projects",
    describe: (serverTitle) => `Group channels in ${serverTitle}.`,
  },
};
const KIND_ORDER = ["text", "forum", "category"] as const;

function CreateChannelDialogForm({
  request,
  serverTitle,
  channels,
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
  const noun = kind === "category" ? "category" : "channel";
  const nounLabel = kind === "category" ? "Category" : "Channel";

  async function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    const nextTitle = title.trim();
    if (!nextTitle) {
      setError(
        `${noun === "category" ? "Category" : "Channel"} name is required.`
      );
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
      <AlertDialogHeader>
        <AlertDialogTitle>Create {nounLabel}</AlertDialogTitle>
        <AlertDialogDescription>
          {KINDS[kind].describe(serverTitle ?? "this server")}
        </AlertDialogDescription>
      </AlertDialogHeader>

      <div className="grid grid-cols-3 gap-2" role="radiogroup">
        {KIND_ORDER.map((value) => [value, KINDS[value]] as const).map(
          ([value, { label, Icon }]) => (
            <Button
              key={value}
              type="button"
              variant="outline"
              role="radio"
              aria-checked={kind === value}
              className={cn(
                "justify-start gap-2",
                kind === value &&
                  "border-primary bg-primary/10 dark:border-primary dark:bg-primary/10 dark:hover:bg-primary/15"
              )}
              disabled={isCreating}
              onClick={() => {
                setKind(value);
              }}
            >
              <Icon className="size-4" />
              {label}
            </Button>
          )
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="channel-title">Name</Label>
        <Input
          id="channel-title"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
          placeholder={KINDS[kind].placeholder}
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
          {isCreating ? "Creating..." : `Create ${nounLabel}`}
        </AlertDialogAction>
      </AlertDialogFooter>
    </form>
  );
}
