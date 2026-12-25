import type { ServerVisibility } from "@runelink/sdk";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const VISIBILITIES = [
  { value: "public", label: "Public", hint: "Anyone can join." },
  { value: "private", label: "Private", hint: "Joining takes an invite." },
] as const;

type VisibilityPickerProps = {
  // Null until one is chosen
  value: ServerVisibility | null;
  onChange: (visibility: ServerVisibility) => void;
  disabled: boolean;
};

export function VisibilityPicker({
  value,
  onChange,
  disabled,
}: VisibilityPickerProps) {
  const hint = VISIBILITIES.find((option) => option.value === value)?.hint;
  return (
    <div className="space-y-2">
      <Label id="server-visibility">Visibility</Label>
      <div className="flex flex-wrap items-center gap-3">
        <ToggleGroup
          aria-labelledby="server-visibility"
          value={value === null ? [] : [value]}
          onValueChange={([next]) => {
            const option = VISIBILITIES.find((item) => item.value === next);
            if (option) onChange(option.value);
          }}
          disabled={disabled}
        >
          {VISIBILITIES.map((option) => (
            <ToggleGroupItem key={option.value} value={option.value}>
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {hint === undefined ? null : (
          <p className="text-sm text-muted-foreground">{hint}</p>
        )}
      </div>
    </div>
  );
}
