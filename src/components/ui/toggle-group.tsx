import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group";

import { cn } from "@/lib/utils";

function ToggleGroup({ className, ...props }: ToggleGroupPrimitive.Props) {
  return (
    <ToggleGroupPrimitive
      data-slot="toggle-group"
      className={cn("bg-muted flex w-fit rounded-lg p-0.5", className)}
      {...props}
    />
  );
}

function ToggleGroupItem({ className, ...props }: TogglePrimitive.Props) {
  return (
    <TogglePrimitive
      data-slot="toggle-group-item"
      className={cn(
        "text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 aria-pressed:bg-background dark:aria-pressed:bg-input/50 aria-pressed:text-foreground inline-flex h-7 flex-1 cursor-pointer items-center justify-center rounded-md px-3 text-[0.8rem] font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:ring-3 disabled:pointer-events-none disabled:opacity-50 aria-pressed:shadow-sm",
        className
      )}
      {...props}
    />
  );
}

export { ToggleGroup, ToggleGroupItem };
