"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import { useCreateNote } from "./annotation-queries";
import { useDraft } from "./drafts";
import { NoteForm, type NoteValues } from "./note-form";

/** "New note" button that opens the form. Without `documentId` the note belongs to the library. */
export function NewNote({ documentId }: { documentId?: string }) {
  const draft = useDraft("new-note");
  const [writing, setWriting] = useState(() => draft.read() !== undefined);
  const create = useCreateNote();

  const save = async ({ title, content }: NoteValues) => {
    try {
      await create.mutateAsync({
        content,
        ...(title ? { title } : {}),
        ...(documentId ? { document_id: documentId } : {}),
      });
      setWriting(false);
    } catch (error) {
      notify.error(error);
      throw error;
    }
  };

  return writing ? (
    <NoteForm id="new-note" onSave={save} onCancel={() => setWriting(false)} />
  ) : (
    <Button className="shrink-0 self-start" onClick={() => setWriting(true)}>
      <Plus aria-hidden="true" /> New note
    </Button>
  );
}
