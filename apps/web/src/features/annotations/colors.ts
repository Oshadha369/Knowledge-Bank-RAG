import type { HighlightColor } from "@/lib/api/types";

/** The highlight colours, each with its name, so colour is never the only way to tell them apart. */
export const HIGHLIGHT_COLORS = [
  { value: "yellow", label: "Yellow", fill: "bg-highlight-yellow" },
  { value: "green", label: "Green", fill: "bg-highlight-green" },
  { value: "blue", label: "Blue", fill: "bg-highlight-blue" },
  { value: "pink", label: "Pink", fill: "bg-highlight-pink" },
  { value: "orange", label: "Orange", fill: "bg-highlight-orange" },
] as const satisfies readonly { value: HighlightColor; label: string; fill: string }[];

export function highlightColor(value: HighlightColor) {
  return HIGHLIGHT_COLORS.find((color) => color.value === value) ?? HIGHLIGHT_COLORS[0];
}
