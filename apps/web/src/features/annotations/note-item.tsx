"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import type { Note } from "@/lib/api/types";
import { useDeleteNote, useUpdateNote } from "./annotation-queries";
import { useDraft } from "./drafts";
import { NoteForm, type NoteValues } from "./note-form";

const DATE = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

/** A name for buttons: the title, or the first words of the note. */
const noteName = (note: Note) => note.title ?? note.content.slice(0, 40);

export function NoteItem({ note, context }: { note: Note; context?: ReactNode }) {
  const draft = useDraft(`note-${note.id}`);
  // An editor with unfinished text opens again by itself.
  const [editing, setEditing] = useState(() => draft.read() !== undefined);
  const [deleting, setDeleting] = useState(false);
  const update = useUpdateNote();
  const remove = useDeleteNote();

  const save = async (values: NoteValues) => {
    try {
      await update.mutateAsync({
        id: note.id,
        changes: { title: values.title || null, content: values.content },
      });
      setEditing(false);
    } catch (error) {
      notify.error(error);
      throw error;
    }
  };

  if (editing) {
    return (
      <li>
        <NoteForm
          id={`note-${note.id}`}
          initial={{ title: note.title ?? "", content: note.content }}
          onSave={save}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className="flex flex-col gap-2 rounded-lg border-2 border-border p-3">
      {note.title ? <h3 className="font-heading text-lg font-semibold">{note.title}</h3> : null}
      <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{note.content}</p>
      <p className="text-muted-foreground">Changed {DATE.format(new Date(note.updated_at))}</p>
      {context}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          aria-label={`Edit note: ${noteName(note)}`}
          onClick={() => setEditing(true)}
        >
          <Pencil aria-hidden="true" /> Edit
        </Button>
        <Button
          variant="ghost"
          aria-label={`Delete note: ${noteName(note)}`}
          onClick={() => setDeleting(true)}
        >
          <Trash2 aria-hidden="true" /> Delete
        </Button>
      </div>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this note?"
        description="It will be gone for good."
        confirmLabel="Delete note"
        destructive
        onConfirm={() => remove.mutate(note.id, { onError: (error) => notify.error(error) })}
      />
    </li>
  );
}
