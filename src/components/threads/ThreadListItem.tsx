import { useAtomValue } from "@effect/atom-react";
import { textChannelRefOf, threadTitle } from "@runelink/sdk";
import type { ServerThread } from "@runelink/sdk";
import { SidebarRow } from "@/components/sidebar/SidebarRow";
import { ThreadActionsMenu } from "@/components/threads/ThreadActionsMenu";
import { getAppRoutePath } from "@/lib/app-route";
import { threadRoute } from "@/lib/conversation";
import {
  readPositionsAtom,
  selectUnreadCount,
} from "@/lib/read-positions-store";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";

type ThreadListItemProps = {
  thread: ServerThread;
  isSelected: boolean;
  indentPx: number;
  canManage: boolean;
  onSelect: (thread: ServerThread) => void;
  onOpenSettings: (thread: ServerThread) => void;
};

export function ThreadListItem({
  thread,
  isSelected,
  indentPx,
  canManage,
  onSelect,
  onOpenSettings,
}: ThreadListItemProps) {
  const contextMenu = useContextActionsMenu();
  const unreadCount = useAtomValue(readPositionsAtom, (state) =>
    selectUnreadCount(state, textChannelRefOf(thread))
  );
  return (
    <SidebarRow
      menuTarget={contextMenu}
      label={threadTitle(thread)}
      isSelected={isSelected}
      indentPx={indentPx}
      unreadCount={unreadCount}
      href={getAppRoutePath(threadRoute(thread))}
      onNavigate={() => {
        onSelect(thread);
      }}
      menu={
        <ThreadActionsMenu
          contextMenu={contextMenu}
          thread={thread}
          canManage={canManage}
          className="absolute top-1/2 right-2 -translate-y-1/2"
          onOpenSettings={onOpenSettings}
        />
      }
    />
  );
}
