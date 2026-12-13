"use client";

import { ArrowRight, Bookmark as BookmarkIcon, Highlighter, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useBookmarks, useBookNotes, useDeleteBookmark, useHighlights } from "./annotation-queries";
import { HighlightItem } from "./highlight-item";
import { NewNote } from "./new-note";
import { NoteItem } from "./note-item";

export type PanelTab = "highlights" | "bookmarks" | "notes";

export interface PanelState {
  tab: PanelTab;
  /** The highlight picked on the page or in the list. */
  activeId: string | null;
  /** The highlight whose editor is open. */
  editingId: string | null;
}

interface Loadable<T> {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  data: T[] | undefined;
  refetch: () => unknown;
}

function TabBody<T>({
  query,
  children,
}: {
  query: Loadable<T>;
  children: (items: T[]) => ReactNode;
}) {
  if (query.isPending) return <ListSkeleton rows={2} label="Loading your marks" />;
  // A failed refresh keeps what is already shown, and any editor open in it.
  if (!query.data) {
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  return <>{children(query.data)}</>;
}

/** Everything the reader has marked in one book. */
export function AnnotationPanel({
  documentId,
  state,
  onChange,
  onGoTo,
}: {
  documentId: string;
  state: PanelState;
  onChange: (state: PanelState) => void;
  /** Shows a page; `at` is how far down it, from 0 to 1. */
  onGoTo: (page: number, at?: number) => void;
}) {
  const highlights = useHighlights(documentId);
  const bookmarks = useBookmarks(documentId);
  const notes = useBookNotes(documentId);
  const removeBookmark = useDeleteBookmark(documentId);

  return (
    <Tabs
      value={state.tab}
      onValueChange={(tab) => onChange({ ...state, tab: tab as PanelTab })}
      className="min-h-0 flex-1 gap-3"
    >
      <TabsList aria-label="Your marks in this book">
        <TabsTrigger value="highlights">Highlights</TabsTrigger>
        <TabsTrigger value="bookmarks">Bookmarks</TabsTrigger>
        <TabsTrigger value="notes">Notes</TabsTrigger>
      </TabsList>

      <TabsContent value="highlights" className="overflow-y-auto">
        <TabBody query={highlights}>
          {(items) =>
            items.length === 0 ? (
              <EmptyState
                icon={Highlighter}
                title="No highlights yet"
                description="Select some text on a page, then choose a colour."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {items.map((highlight) => (
                  <HighlightItem
                    key={highlight.id}
                    highlight={highlight}
                    active={state.activeId === highlight.id}
                    editing={state.editingId === highlight.id}
                    onEdit={(editing) =>
                      onChange({
                        ...state,
                        activeId: highlight.id,
                        editingId: editing ? highlight.id : null,
                      })
                    }
                    onGoTo={() => {
                      onChange({ ...state, activeId: highlight.id, editingId: null });
                      onGoTo(highlight.page, highlight.rects[0]?.y);
                    }}
                  />
                ))}
              </ul>
            )
          }
        </TabBody>
      </TabsContent>

      <TabsContent value="bookmarks" className="overflow-y-auto">
        <TabBody query={bookmarks}>
          {(items) =>
            items.length === 0 ? (
              <EmptyState
                icon={BookmarkIcon}
                title="No bookmarks yet"
                description="Press Bookmark to keep your place on a page."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {items.map((bookmark) => (
                  <li key={bookmark.id} className="rounded-lg border-2 border-border p-3">
                    <p className="font-semibold">Page {bookmark.page}</p>
                    {bookmark.label ? <p>{bookmark.label}</p> : null}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        aria-label={`Go to the bookmark on page ${bookmark.page}`}
                        onClick={() => onGoTo(bookmark.page)}
                      >
                        <ArrowRight aria-hidden="true" /> Go to
                      </Button>
                      <Button
                        variant="ghost"
                        aria-label={`Remove the bookmark on page ${bookmark.page}`}
                        onClick={() =>
                          void removeBookmark
                            .mutateAsync(bookmark.id)
                            .catch((error: unknown) => notify.error(error))
                        }
                      >
                        <Trash2 aria-hidden="true" /> Remove
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
        </TabBody>
      </TabsContent>

      <TabsContent value="notes" className="flex flex-col gap-3 overflow-y-auto">
        <NewNote documentId={documentId} />
        <TabBody query={notes}>
          {(items) =>
            items.length === 0 ? (
              <p className="text-muted-foreground">No notes about this book yet.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {items.map((note) => (
                  <NoteItem key={note.id} note={note} />
                ))}
              </ul>
            )
          }
        </TabBody>
      </TabsContent>
    </Tabs>
  );
}
