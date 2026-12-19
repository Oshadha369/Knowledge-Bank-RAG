"use client";

import { ArrowRight, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { Highlight, HighlightColor } from "@/lib/api/types";
import { useDeleteHighlight, useUpdateHighlight } from "./annotation-queries";
import { ColorButtons, Swatch } from "./color-buttons";
import { highlightColor } from "./colors";
import { useDraft } from "./drafts";

const NOTE_MAX = 5000;

interface Edit {
  color: HighlightColor;
  note: string;
}

function HighlightEditor({ highlight, onDone }: { highlight: Highlight; onDone: () => void }) {
  const update = useUpdateHighlight(highlight.document_id);
  const draft = useDraft<Edit>(`highlight-${highlight.id}`);
  const [edit, setEdit] = useState<Edit>(
    () => draft.read() ?? { color: highlight.color, note: highlight.note ?? "" },
  );
  const change = (next: Edit) => {
    draft.keep(next);
    setEdit(next);
  };
  const close = () => {
    draft.drop();
    onDone();
  };
  const id = `highlight-note-${highlight.id}`;

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        update
          .mutateAsync({
            id: highlight.id,
            changes: { color: edit.color, note: edit.note.trim() || null },
          })
          .then(close)
          .catch((error: unknown) => notify.error(error));
      }}
    >
      <fieldset>
        <legend className="mb-2 font-semibold">Colour</legend>
        <ColorButtons selected={edit.color} onPick={(color) => change({ ...edit, color })} />
      </fieldset>
      <label htmlFor={id} className="font-semibold">
        Note on this highlight
      </label>
      <Textarea
        id={id}
        value={edit.note}
        maxLength={NOTE_MAX}
        autoFocus
        onChange={(event) => change({ ...edit, note: event.target.value })}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="outline" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** One highlight in the side panel. `active` is the one picked on the page or in this list. */
export function HighlightItem({
  highlight,
  active,
  editing,
  onEdit,
  onGoTo,
}: {
  highlight: Highlight;
  active: boolean;
  editing: boolean;
  onEdit: (editing: boolean) => void;
  onGoTo: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const remove = useDeleteHighlight(highlight.document_id);
  const color = highlightColor(highlight.color);
  const item = useRef<HTMLLIElement>(null);
  const name = `${color.label.toLowerCase()} highlight on page ${highlight.page}`;

  useEffect(() => {
    if (active) item.current?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  return (
    <li
      ref={item}
      aria-current={active ? "true" : undefined}
      className="flex flex-col gap-2 rounded-lg border-2 border-border p-3 aria-[current=true]:border-primary"
    >
      <p className="flex items-center gap-2 font-semibold">
        <Swatch fill={color.fill} /> {color.label}, page {highlight.page}
      </p>
      {highlight.text_excerpt ? (
        <blockquote className="line-clamp-3 [overflow-wrap:anywhere]">
          “{highlight.text_excerpt}”
        </blockquote>
      ) : null}
      {editing ? (
        <HighlightEditor highlight={highlight} onDone={() => onEdit(false)} />
      ) : (
        <>
          {highlight.note ? (
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">
              <span className="font-semibold">Note: </span>
              {highlight.note}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" aria-label={`Go to the ${name}`} onClick={onGoTo}>
              <ArrowRight aria-hidden="true" /> Go to
            </Button>
            <Button variant="outline" aria-label={`Edit the ${name}`} onClick={() => onEdit(true)}>
              <Pencil aria-hidden="true" /> Edit
            </Button>
            <Button
              variant="ghost"
              aria-label={`Delete the ${name}`}
              onClick={() => setDeleting(true)}
            >
              <Trash2 aria-hidden="true" /> Delete
            </Button>
          </div>
        </>
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this highlight?"
        description={
          highlight.note ? "Its note will be deleted too." : "The text stays in the book."
        }
        confirmLabel="Delete highlight"
        destructive
        // The item leaves the list at once, so the failure is reported through the promise.
        onConfirm={() =>
          void remove.mutateAsync(highlight.id).catch((error: unknown) => notify.error(error))
        }
      />
    </li>
  );
}
