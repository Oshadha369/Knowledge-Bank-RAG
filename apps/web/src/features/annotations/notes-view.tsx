"use client";

import { BookOpen, StickyNote } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { friendlyMessage } from "@/lib/api/error-messages";
import { useDocument } from "@/features/documents";
import { useAllNotes } from "./annotation-queries";
import { NewNote } from "./new-note";
import { NoteItem } from "./note-item";

/** Says which book a note is about, with a way to open it. */
function BookOfNote({ documentId }: { documentId: string }) {
  const book = useDocument(documentId);
  if (!book.data) return null;
  return (
    <p className="flex items-center gap-2">
      <BookOpen className="size-5 shrink-0" aria-hidden="true" />
      {book.data.status === "ready" ? (
        <Link
          href={`/documents/${documentId}`}
          className="inline-flex min-h-11 items-center font-semibold text-primary underline"
        >
          {book.data.name}
        </Link>
      ) : (
        <span className="font-semibold">{book.data.name}</span>
      )}
    </p>
  );
}

/** Every short note: the ones about the whole library and the ones about a book. */
export function NotesView() {
  const notes = useAllNotes();
  const items = notes.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Your notes" description="Short notes about your library and your books." />
      <NewNote />
      {notes.isPending ? (
        <ListSkeleton label="Loading your notes" />
      ) : notes.isError && !notes.data ? (
        <ErrorState error={notes.error} onRetry={() => void notes.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={StickyNote}
          title="No notes yet"
          description="Write a note to remember something, such as what to revise."
        />
      ) : (
        <>
          <h2 className="sr-only">All notes</h2>
          <ul className="flex flex-col gap-3">
            {items.map((note) => (
              <NoteItem
                key={note.id}
                note={note}
                context={note.document_id ? <BookOfNote documentId={note.document_id} /> : null}
              />
            ))}
          </ul>
        </>
      )}
      {notes.isError && notes.data ? (
        <p role="alert" className="text-center font-semibold text-destructive">
          {friendlyMessage(notes.error)}
        </p>
      ) : null}
      {notes.hasNextPage ? (
        <Button
          variant="outline"
          className="self-center"
          disabled={notes.isFetchingNextPage}
          onClick={() => void notes.fetchNextPage()}
        >
          {notes.isFetchingNextPage ? "Loading…" : "Show more"}
        </Button>
      ) : null}
    </div>
  );
}
