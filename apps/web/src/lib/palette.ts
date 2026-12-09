import type { HighlightColor, ShelfColor } from "@/lib/api/types";

// Palette keys from the contract mapped to design tokens (globals.css). Class names are written out in
// full so Tailwind can see them. Colour is never the only signal: shelves also carry an icon and a name.

export const SHELF_COLORS: readonly ShelfColor[] = [
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
];

export const SHELF_COLOR_LABELS: Record<ShelfColor, string> = {
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  teal: "Teal",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
};

export const SHELF_COLOR_CLASSES: Record<ShelfColor, { text: string; tint: string; bg: string }> = {
  red: { text: "text-shelf-red", tint: "bg-shelf-red-tint", bg: "bg-shelf-red" },
  orange: { text: "text-shelf-orange", tint: "bg-shelf-orange-tint", bg: "bg-shelf-orange" },
  yellow: { text: "text-shelf-yellow", tint: "bg-shelf-yellow-tint", bg: "bg-shelf-yellow" },
  green: { text: "text-shelf-green", tint: "bg-shelf-green-tint", bg: "bg-shelf-green" },
  teal: { text: "text-shelf-teal", tint: "bg-shelf-teal-tint", bg: "bg-shelf-teal" },
  blue: { text: "text-shelf-blue", tint: "bg-shelf-blue-tint", bg: "bg-shelf-blue" },
  purple: { text: "text-shelf-purple", tint: "bg-shelf-purple-tint", bg: "bg-shelf-purple" },
  pink: { text: "text-shelf-pink", tint: "bg-shelf-pink-tint", bg: "bg-shelf-pink" },
};

export const HIGHLIGHT_COLORS: readonly HighlightColor[] = [
  "yellow",
  "green",
  "blue",
  "pink",
  "orange",
];

export const HIGHLIGHT_COLOR_LABELS: Record<HighlightColor, string> = {
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  pink: "Pink",
  orange: "Orange",
};

export const HIGHLIGHT_COLOR_CLASSES: Record<HighlightColor, string> = {
  yellow: "bg-highlight-yellow",
  green: "bg-highlight-green",
  blue: "bg-highlight-blue",
  pink: "bg-highlight-pink",
  orange: "bg-highlight-orange",
};
