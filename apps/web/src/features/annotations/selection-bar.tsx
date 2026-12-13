import { StickyNote, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { HighlightColor } from "@/lib/api/types";
import { ColorButtons } from "./color-buttons";

/**
 * Appears while text is selected. Pressing a button must not clear the selection, which is why the
 * pointer press is cancelled.
 */
export function SelectionBar({
  busy,
  onHighlight,
  onAddNote,
  onCancel,
}: {
  busy: boolean;
  onHighlight: (color: HighlightColor) => void;
  onAddNote: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Highlight the selected text"
      data-selection-bar
      onPointerDown={(event) => event.preventDefault()}
      className="pointer-events-auto flex max-h-full flex-wrap items-center gap-2 overflow-y-auto rounded-lg border-2 border-input bg-popover p-2 shadow-lg"
    >
      <p className="font-semibold">Highlight:</p>
      <ColorButtons disabled={busy} onPick={onHighlight} />
      <Button type="button" variant="outline" disabled={busy} onClick={onAddNote}>
        <StickyNote aria-hidden="true" /> Add a note
      </Button>
      <Button type="button" variant="ghost" onClick={onCancel}>
        <X aria-hidden="true" /> Cancel
      </Button>
    </div>
  );
}
