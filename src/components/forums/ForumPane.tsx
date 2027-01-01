import { useAtomValue } from "@effect/atom-react";
import { serverRefOf } from "@runelink/sdk";
import type { ServerChannel, ServerThread, UserRef } from "@runelink/sdk";
import {
  ArrowLeft,
  CheckCheck,
  Ellipsis,
  MessagesSquare,
  Plus,
  Settings,
} from "lucide-react";
import { useDeferredValue, useState } from "react";
import { HeaderTitleButton } from "@/components/HeaderTitleButton";
import { NavigationLink } from "@/components/NavigationLink";
import { PostList } from "@/components/forums/PostList";
import { PostListControls } from "@/components/forums/PostListControls";
import { MembersButton } from "@/components/members/MembersPane";
import { DeleteThreadsDialog } from "@/components/threads/DeleteThreadsDialog";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getAppRoutePath } from "@/lib/app-route";
import type { AppRoute } from "@/lib/app-route";
import type { PostListQuery } from "@/lib/post-list-query";
import {
  markForumRead,
  readPositionsAtom,
  selectForumUnreadCount,
} from "@/lib/read-positions-store";
import type { ForumServerChannel } from "@/lib/runelink-store-utils";
import { runPromise } from "@/lib/runtime";
import { usePostList } from "@/lib/use-post-list";

/**
 * A forum's posts, as cards sorted and filtered by the query in the URL, with
 * more loading as they scroll.
 */
export function ForumPane({
  channel,
  query,
  onQueryChange,
  canManage,
  activeAccount,
  onOpenRoute,
  onDeselectChannel,
  onEditChannel,
}: {
  channel: ForumServerChannel;
  query: PostListQuery;
  onQueryChange: (query: PostListQuery) => void;
  // Whether the user can edit the channel
  canManage: boolean;
  activeAccount: UserRef | null;
  onOpenRoute: (route: AppRoute) => void;
  onDeselectChannel: () => void;
  onEditChannel: (channel: ServerChannel) => void;
}) {
  const list = usePostList(channel, query, true);
  // The list and its controls render after the header, which shows at once
  const arePostsShown = useDeferredValue(true, false);
  const [postPendingDelete, setPostPendingDelete] =
    useState<ServerThread | null>(null);
  const readPositions = useAtomValue(readPositionsAtom);
  const newPostRoute: AppRoute = {
    screen: "new-post",
    serverRef: serverRefOf(channel),
    channelId: channel.id,
  };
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
            <MessagesSquare className="size-5 shrink-0 text-muted-foreground" />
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
            <NavigationLink
              href={getAppRoutePath(newPostRoute)}
              onNavigate={() => {
                onOpenRoute(newPostRoute);
              }}
              className={buttonVariants({ size: "sm" })}
            >
              <Plus className="size-4" />
              New Post
            </NavigationLink>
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
                  disabled={
                    selectForumUnreadCount(readPositions, channel) === 0
                  }
                  onClick={() => {
                    void runPromise(markForumRead(channel));
                  }}
                >
                  <CheckCheck className="size-4" />
                  <span className="font-medium">Mark All as Read</span>
                </DropdownMenuItem>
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
            <MembersButton />
          </div>
        </div>
      </header>
      {arePostsShown ? (
        <PostList
          channel={channel}
          list={list}
          canManage={canManage}
          activeAccount={activeAccount}
          onOpenRoute={onOpenRoute}
          onDelete={setPostPendingDelete}
        >
          <PostListControls query={query} onChange={onQueryChange} />
        </PostList>
      ) : (
        <div className="flex-1" />
      )}
      <DeleteThreadsDialog
        threads={postPendingDelete === null ? null : [postPendingDelete]}
        isPost
        onOpenChange={(open) => {
          if (!open) setPostPendingDelete(null);
        }}
      />
    </section>
  );
}
