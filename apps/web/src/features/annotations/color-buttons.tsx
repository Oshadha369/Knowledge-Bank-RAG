import { Button } from "@/components/ui/button";
import type { HighlightColor } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { HIGHLIGHT_COLORS } from "./colors";

export function Swatch({ fill }: { fill: string }) {
  return (
    <span aria-hidden="true" className={cn("size-4 rounded-full border border-input", fill)} />
  );
}

/** One labelled button per highlight colour. `selected` marks the one in use. */
export function ColorButtons({
  selected,
  disabled,
  onPick,
}: {
  selected?: HighlightColor | undefined;
  disabled?: boolean;
  onPick: (color: HighlightColor) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {HIGHLIGHT_COLORS.map((color) => (
        <Button
          key={color.value}
          type="button"
          variant={selected === color.value ? "secondary" : "outline"}
          aria-pressed={selected === undefined ? undefined : selected === color.value}
          disabled={disabled}
          className="px-3"
          onClick={() => onPick(color.value)}
        >
          <Swatch fill={color.fill} /> {color.label}
        </Button>
      ))}
    </div>
  );
}
