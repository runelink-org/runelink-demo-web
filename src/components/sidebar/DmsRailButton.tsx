import { NavigationLink } from "@/components/NavigationLink";
import { useRailTooltip } from "@/components/sidebar/use-rail-tooltip";
import { cn } from "@/lib/utils";

type DmsRailButtonProps = {
  href: string;
  isSelected: boolean;
  onSelect: () => void;
};

/** Opens the account's DMs from the RuneLink logo at the top of the rail. */
export function DmsRailButton({
  href,
  isSelected,
  onSelect,
}: DmsRailButtonProps) {
  const railTooltip = useRailTooltip<HTMLAnchorElement>("Direct Messages");

  return (
    <>
      <NavigationLink
        {...railTooltip.targetProps}
        ref={railTooltip.ref}
        href={href}
        className={cn(
          "group relative flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl border",
          isSelected
            ? "border-primary/30 bg-primary text-primary-foreground"
            : "border-sidebar-border bg-sidebar-accent text-sidebar-foreground hover:border-sidebar-foreground/35 hover:bg-sidebar-accent/80"
        )}
        onNavigate={onSelect}
        aria-current={isSelected ? "location" : undefined}
        aria-label="Direct Messages"
      >
        <span
          className="pointer-events-none absolute -left-2 top-1/2 h-6 w-1 -translate-y-1/2 rounded-full bg-primary opacity-0 transition-[height,opacity] group-hover:opacity-60 data-[selected=true]:h-8 data-[selected=true]:opacity-100"
          data-selected={isSelected}
        />
        <span
          aria-hidden
          className="size-8 bg-current [mask:url(/logos/runelink_logo_black.svg)_center/contain_no-repeat]"
        />
      </NavigationLink>
      {railTooltip.tooltip}
    </>
  );
}
