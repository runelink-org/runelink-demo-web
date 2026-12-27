import {
  Clock,
  Cog,
  MonitorSmartphone,
  Moon,
  Sun,
  Volume2,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useContextActionsMenu } from "@/lib/use-context-actions-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Menu } from "@base-ui/react/menu";
import { useAtomValue } from "@effect/atom-react";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { hourCycleAtom, setHourCycle } from "@/lib/hour-cycle";
import {
  messageSoundsAtom,
  messageSoundVolumeAtom,
  previewMessageSound,
  setMessageSounds,
  setMessageSoundVolume,
} from "@/lib/message-sound";
import {
  initializeThemeStore,
  resolveTheme,
  setSelectedTheme,
  themeAtom,
} from "@/lib/theme";

const MESSAGE_SOUNDS = [
  { value: "all", label: "All Messages" },
  { value: "dms", label: "DMs Only" },
  { value: "off", label: "Off" },
];

const TIME_FORMATS = [
  { value: "h12", label: "12H" },
  { value: "h23", label: "24H" },
];

export function ServerRailSettingsMenu() {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const contextMenu = useContextActionsMenu();
  const isMenuOpen = contextMenu.menuProps.open;
  const [isTooltipVisible, setIsTooltipVisible] = useState(false);
  const [tooltipPosition, setTooltipPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const selectedTheme = useAtomValue(themeAtom, (state) => state.selectedTheme);
  const systemTheme = useAtomValue(themeAtom, (state) => state.systemTheme);
  const hourCycle = useAtomValue(hourCycleAtom);
  const messageSounds = useAtomValue(messageSoundsAtom);
  const messageSoundVolume = useAtomValue(messageSoundVolumeAtom);
  const timeFormatLabelId = useId();
  const volumeLabelId = useId();

  const effectiveTheme = resolveTheme(selectedTheme, systemTheme);
  const isFollowingSystem = selectedTheme === "system";

  useEffect(() => {
    initializeThemeStore();
  }, []);

  useEffect(() => {
    if (!isTooltipVisible) return undefined;

    function updateTooltipPosition() {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }

      setTooltipPosition({
        top: rect.top + rect.height / 2,
        left: rect.right + 12,
      });
    }

    updateTooltipPosition();

    window.addEventListener("scroll", updateTooltipPosition, true);
    window.addEventListener("resize", updateTooltipPosition);

    return () => {
      window.removeEventListener("scroll", updateTooltipPosition, true);
      window.removeEventListener("resize", updateTooltipPosition);
    };
  }, [isTooltipVisible]);

  function showTooltip() {
    if (isMenuOpen) return;

    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    setTooltipPosition({
      top: rect.top + rect.height / 2,
      left: rect.right + 12,
    });
    setIsTooltipVisible(true);
  }

  function hideTooltip() {
    setIsTooltipVisible(false);
  }

  return (
    <>
      <DropdownMenu {...contextMenu.menuProps}>
        <DropdownMenuTrigger
          {...contextMenu.targetProps}
          render={<button type="button" aria-label="Settings" />}
        >
          <span
            ref={triggerRef}
            className="flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl border border-sidebar-border bg-sidebar-accent text-sidebar-foreground transition hover:border-sidebar-foreground/35 hover:bg-sidebar-accent/80"
            onMouseEnter={showTooltip}
            onMouseLeave={hideTooltip}
          >
            <Cog className="size-5" />
          </span>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          side="right"
          align="end"
          sideOffset={10}
          className="w-72 rounded-2xl p-2"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel className="px-3 py-2 text-xs uppercase">
              Settings
            </DropdownMenuLabel>

            <DropdownMenuSeparator />

            <DropdownMenuCheckboxItem
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              checked={isFollowingSystem}
              onCheckedChange={(checked) => {
                setSelectedTheme(checked ? "system" : effectiveTheme);
              }}
            >
              <MonitorSmartphone className="size-4" />
              <span className="font-medium">Match System Theme</span>
            </DropdownMenuCheckboxItem>

            <DropdownMenuCheckboxItem
              className="cursor-pointer gap-3 rounded-xl px-3 py-2"
              checked={effectiveTheme === "dark"}
              onCheckedChange={(checked) => {
                setSelectedTheme(checked ? "dark" : "light");
              }}
            >
              {effectiveTheme === "dark" ? (
                <Moon className="size-4" />
              ) : (
                <Sun className="size-4" />
              )}
              <span className="font-medium">Dark Mode</span>
            </DropdownMenuCheckboxItem>

            <DropdownMenuRadioGroup
              aria-labelledby={timeFormatLabelId}
              className="flex items-center gap-3 px-3 py-1 text-sm"
              value={hourCycle}
              onValueChange={setHourCycle}
            >
              <Clock className="size-4" />
              <span id={timeFormatLabelId} className="font-medium">
                Time Format
              </span>
              {/* Looks like a ToggleGroup, but its items are the menu's, so
                  that the arrow keys reach them */}
              <div className="ml-auto flex rounded-lg bg-muted p-0.5">
                {TIME_FORMATS.map(({ value, label }) => (
                  <Menu.RadioItem
                    key={value}
                    value={value}
                    className="inline-flex h-6 cursor-pointer items-center rounded-md px-2.5 text-[0.8rem] font-medium text-muted-foreground transition-all outline-none select-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-background data-checked:text-foreground data-checked:shadow-sm dark:data-checked:bg-input/50"
                  >
                    {label}
                  </Menu.RadioItem>
                ))}
              </div>
            </DropdownMenuRadioGroup>

            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="cursor-pointer gap-3 rounded-xl px-3 py-2">
                <Volume2 className="size-4" />
                <span className="font-medium">Message Sounds</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-48 rounded-2xl p-2">
                <DropdownMenuRadioGroup
                  value={messageSounds}
                  onValueChange={setMessageSounds}
                >
                  {MESSAGE_SOUNDS.map(({ value, label }) => (
                    <DropdownMenuRadioItem
                      key={value}
                      value={value}
                      className="cursor-pointer rounded-xl px-3 py-2 font-medium"
                    >
                      {label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <div
                  className={cn(
                    "flex flex-col gap-3 px-3 py-2",
                    messageSounds === "off" && "cursor-not-allowed"
                  )}
                >
                  <span
                    id={volumeLabelId}
                    className={cn(
                      "text-sm font-medium",
                      messageSounds === "off" && "opacity-50"
                    )}
                  >
                    Volume
                  </span>
                  <Slider
                    aria-labelledby={volumeLabelId}
                    disabled={messageSounds === "off"}
                    value={messageSoundVolume * 100}
                    onValueChange={(value) => {
                      if (typeof value === "number") {
                        setMessageSoundVolume(value / 100);
                      }
                    }}
                    onValueCommitted={previewMessageSound}
                  />
                </div>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {isTooltipVisible &&
      !isMenuOpen &&
      tooltipPosition &&
      typeof document !== "undefined"
        ? createPortal(
            <div
              className="pointer-events-none fixed z-[100] rounded-xl border border-sidebar-border/80 bg-sidebar px-4 py-3 shadow-lg shadow-black/8"
              style={{
                top: tooltipPosition.top,
                left: tooltipPosition.left,
                transform: "translateY(-50%)",
              }}
            >
              <p className="whitespace-nowrap text-sm font-medium text-sidebar-foreground">
                Settings
              </p>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
