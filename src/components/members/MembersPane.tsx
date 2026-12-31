import { PanelRight, Users } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode, Ref } from "react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { tryGetItem, trySetItem } from "@/lib/account-storage";

const MEMBERS_PANE_OPEN_KEY = "runelink.demo.members-pane-open";
const MEMBERS_PANE_WIDTH_KEY = "runelink.demo.members-pane-width";
const DEFAULT_MEMBERS_PANE_WIDTH = 240;
const MIN_MEMBERS_PANE_WIDTH = 180;
const MAX_MEMBERS_PANE_WIDTH = 360;

const MembersButtonContext = createContext<ReactNode>(null);

/**
 * Shows the members of the open page, last in its header. Nothing for a page
 * without members, or while the members pane is open, which has the button to
 * hide it.
 */
export function MembersButton() {
  return useContext(MembersButtonContext);
}

type MembersPaneToggleProps = {
  isOpen: boolean;
  onToggle: () => void;
  ref: Ref<HTMLButtonElement>;
};

function MembersPaneToggle({ isOpen, onToggle, ref }: MembersPaneToggleProps) {
  const label = isOpen ? "Hide members" : "Show members";

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            ref={ref}
            type="button"
            variant="ghost"
            size="icon"
            className="size-9 shrink-0 rounded-full text-muted-foreground"
            onClick={onToggle}
            aria-label={label}
          />
        }
      >
        <PanelRight className="size-4" />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

function loadStoredMembersPaneOpen(): boolean {
  return tryGetItem(MEMBERS_PANE_OPEN_KEY) !== "false";
}

function clampMembersPaneWidth(value: number): number {
  return Math.min(
    MAX_MEMBERS_PANE_WIDTH,
    Math.max(MIN_MEMBERS_PANE_WIDTH, value)
  );
}

function loadStoredMembersPaneWidth(): number {
  const storedWidth = tryGetItem(MEMBERS_PANE_WIDTH_KEY);
  if (storedWidth == null || storedWidth === "") {
    return DEFAULT_MEMBERS_PANE_WIDTH;
  }

  const parsedWidth = Number(storedWidth);
  return Number.isFinite(parsedWidth)
    ? clampMembersPaneWidth(parsedWidth)
    : DEFAULT_MEMBERS_PANE_WIDTH;
}

/** A page with the members pane beside it, which its `MembersButton` opens. */
export function MembersPaneLayout({
  members,
  onOpenMembers,
  children,
}: {
  // Shown in the pane when passed, which App does on wide screens
  members: ReactNode;
  // Opens the full-screen members page when there is no members pane. It is
  // absent for a page without members.
  onOpenMembers?: () => void;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(loadStoredMembersPaneOpen);
  const [width, setWidth] = useState(loadStoredMembersPaneWidth);
  const hasPane = Boolean(members);
  // Set by toggling until the other toggle, which replaces the pressed one,
  // mounts and takes over focus. One mounting with another page doesn't.
  const isFocusMovingRef = useRef(false);

  useEffect(() => {
    trySetItem(MEMBERS_PANE_WIDTH_KEY, String(width));
  }, [width]);

  const handleToggle = useCallback(() => {
    const nextIsOpen = !isOpen;
    setIsOpen(nextIsOpen);
    trySetItem(MEMBERS_PANE_OPEN_KEY, String(nextIsOpen));
    isFocusMovingRef.current = true;
  }, [isOpen]);

  const toggleRef = useCallback((toggle: HTMLButtonElement | null) => {
    if (toggle === null || !isFocusMovingRef.current) return;
    isFocusMovingRef.current = false;
    toggle.focus();
  }, []);

  const membersButton = useMemo(() => {
    if (hasPane) {
      return isOpen ? null : (
        <MembersPaneToggle
          ref={toggleRef}
          isOpen={false}
          onToggle={handleToggle}
        />
      );
    }
    return onOpenMembers === undefined ? null : (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        // Settings link to the members on mobile, where headers are short of room
        className="size-9 rounded-full max-sm:hidden"
        onClick={onOpenMembers}
        aria-label="Show members"
      >
        <Users className="size-4" />
      </Button>
    );
  }, [handleToggle, hasPane, isOpen, onOpenMembers, toggleRef]);

  function handleResizeStart(event: React.PointerEvent<HTMLButtonElement>) {
    event.preventDefault();

    const startX = event.clientX;
    const startWidth = width;

    // The pane is on the right, so dragging left widens it
    function handlePointerMove(pointerEvent: PointerEvent) {
      setWidth(
        clampMembersPaneWidth(startWidth - (pointerEvent.clientX - startX))
      );
    }

    function handlePointerUp() {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
  }

  return (
    <>
      <MembersButtonContext value={membersButton}>
        {children}
      </MembersButtonContext>
      {hasPane && isOpen ? (
        <>
          <button
            type="button"
            className="group relative flex w-3 shrink-0 cursor-col-resize touch-none items-stretch justify-center bg-sidebar/40 transition hover:bg-sidebar-accent/60"
            aria-label="Resize members pane"
            onPointerDown={handleResizeStart}
          >
            <Separator
              orientation="vertical"
              className="bg-sidebar-border transition group-hover:bg-primary"
            />
          </button>
          <aside
            aria-labelledby="members-pane-title"
            className="flex shrink-0 flex-col bg-background"
            style={{ width: `${width}px` }}
          >
            <div className="flex items-center justify-between gap-2 border-b border-border/70 py-4 pr-6 pl-4">
              <p
                id="members-pane-title"
                className="text-sm font-semibold text-foreground"
              >
                Members
              </p>
              <MembersPaneToggle
                ref={toggleRef}
                isOpen
                onToggle={handleToggle}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-4">
              {members}
            </div>
          </aside>
        </>
      ) : null}
    </>
  );
}
