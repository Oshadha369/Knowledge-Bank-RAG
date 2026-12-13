"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient, unwrap } from "@/lib/api/client";
import { fetchAll } from "@/lib/api/fetch-all";
import type {
  Bookmark,
  Highlight,
  HighlightCreate,
  HighlightUpdate,
  NoteCreate,
  NoteUpdate,
} from "@/lib/api/types";

const NOTES_PAGE = 30;

export const annotationKeys = {
  all: ["annotations"] as const,
  highlights: (documentId: string) => [...annotationKeys.all, "highlights", documentId] as const,
  bookmarks: (documentId: string) => [...annotationKeys.all, "bookmarks", documentId] as const,
  bookNotes: (documentId: string) => [...annotationKeys.all, "notes", documentId] as const,
  allNotes: () => [...annotationKeys.all, "notes", "library"] as const,
};

/** Every highlight of one book: the pages need them all to draw them. */
export function useHighlights(documentId: string) {
  return useQuery({
    queryKey: annotationKeys.highlights(documentId),
    queryFn: () =>
      fetchAll((cursor) =>
        unwrap(
          apiClient.GET("/documents/{id}/highlights", {
            params: { path: { id: documentId }, query: { limit: 100, cursor } },
          }),
        ),
      ),
  });
}

export function useBookmarks(documentId: string) {
  return useQuery({
    queryKey: annotationKeys.bookmarks(documentId),
    queryFn: () =>
      fetchAll((cursor) =>
        unwrap(
          apiClient.GET("/documents/{id}/bookmarks", {
            params: { path: { id: documentId }, query: { limit: 100, cursor } },
          }),
        ),
      ),
  });
}

export function useBookNotes(documentId: string) {
  return useQuery({
    queryKey: annotationKeys.bookNotes(documentId),
    queryFn: () =>
      fetchAll((cursor) =>
        unwrap(
          apiClient.GET("/notes", {
            params: { query: { limit: 100, cursor, document_id: documentId } },
          }),
        ),
      ),
  });
}

/** Library notes and book notes together, a page at a time. */
export function useAllNotes() {
  return useInfiniteQuery({
    queryKey: annotationKeys.allNotes(),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        apiClient.GET("/notes", { params: { query: { limit: NOTES_PAGE, cursor: pageParam } } }),
      ),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
}

/** Notes wait for the server, then are read again. */
function useChange<Input, Output>(mutationFn: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: annotationKeys.all }),
  });
}

/**
 * A change shown before the server answers, and undone if it fails (D-29). `apply` returns the list as
 * it will look once the change is saved.
 */
function useInstantChange<Item, Input, Output>(
  queryKey: readonly unknown[],
  mutationFn: (input: Input) => Promise<Output>,
  apply: (items: Item[], input: Input) => Item[],
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<Item[]>(queryKey);
      if (previous) queryClient.setQueryData<Item[]>(queryKey, apply(previous, input));
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: annotationKeys.all }),
  });
}

/** Stands in for the server's id and dates until the real item arrives. */
const draftStamp = () => {
  const at = new Date().toISOString();
  return { id: crypto.randomUUID(), created_at: at, updated_at: at };
};

export function useCreateHighlight(documentId: string) {
  return useInstantChange<Highlight, HighlightCreate, Highlight>(
    annotationKeys.highlights(documentId),
    (body) =>
      unwrap(
        apiClient.POST("/documents/{id}/highlights", {
          params: { path: { id: documentId } },
          body,
        }),
      ),
    (items, body) => [
      ...items,
      {
        ...draftStamp(),
        document_id: documentId,
        page: body.page,
        rects: body.rects,
        color: body.color,
        text_excerpt: body.text_excerpt ?? null,
        note: body.note ?? null,
      },
    ],
  );
}

export function useUpdateHighlight(documentId: string) {
  return useInstantChange<Highlight, { id: string; changes: HighlightUpdate }, Highlight>(
    annotationKeys.highlights(documentId),
    ({ id, changes }) =>
      unwrap(apiClient.PATCH("/highlights/{id}", { params: { path: { id } }, body: changes })),
    (items, { id, changes }) =>
      items.map((item) => (item.id === id ? { ...item, ...changes } : item)),
  );
}

export function useDeleteHighlight(documentId: string) {
  return useInstantChange<Highlight, string, unknown>(
    annotationKeys.highlights(documentId),
    (id) => unwrap(apiClient.DELETE("/highlights/{id}", { params: { path: { id } } })),
    (items, id) => items.filter((item) => item.id !== id),
  );
}

export function useAddBookmark(documentId: string) {
  return useInstantChange<Bookmark, number, Bookmark>(
    annotationKeys.bookmarks(documentId),
    (page) =>
      unwrap(
        apiClient.POST("/documents/{id}/bookmarks", {
          params: { path: { id: documentId } },
          body: { page },
        }),
      ),
    (items, page) =>
      [...items, { ...draftStamp(), document_id: documentId, page, label: null }].sort(
        (a, b) => a.page - b.page,
      ),
  );
}

export function useDeleteBookmark(documentId: string) {
  return useInstantChange<Bookmark, string, unknown>(
    annotationKeys.bookmarks(documentId),
    (id) => unwrap(apiClient.DELETE("/bookmarks/{id}", { params: { path: { id } } })),
    (items, id) => items.filter((item) => item.id !== id),
  );
}

export function useCreateNote() {
  return useChange((body: NoteCreate) => unwrap(apiClient.POST("/notes", { body })));
}

export function useUpdateNote() {
  return useChange(({ id, changes }: { id: string; changes: NoteUpdate }) =>
    unwrap(apiClient.PATCH("/notes/{id}", { params: { path: { id } }, body: changes })),
  );
}

export function useDeleteNote() {
  return useChange((id: string) =>
    unwrap(apiClient.DELETE("/notes/{id}", { params: { path: { id } } })),
  );
}
