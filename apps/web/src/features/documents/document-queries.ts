"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient, unwrap } from "@/lib/api/client";
import type { Document } from "@/lib/api/types";

const PAGE_SIZE = 30;
const POLL_MS = 2000;

export const documentKeys = {
  all: ["documents"] as const,
  shelf: (shelfId: string, q: string) => [...documentKeys.all, "shelf", shelfId, q] as const,
  search: (q: string) => [...documentKeys.all, "search", q] as const,
  one: (id: string) => [...documentKeys.all, "one", id] as const,
};

export const isBusy = (document: Document) =>
  document.status === "uploading" || document.status === "processing";

interface Page {
  items: Document[];
  next_cursor: string | null;
}

/** Checks the list again every couple of seconds while any book is still being read (FR-052). */
function pollWhileBusy(data: { pages: Page[] } | undefined): number | false {
  return data?.pages.some((page) => page.items.some(isBusy)) ? POLL_MS : false;
}

export function useShelfDocuments(shelfId: string, q: string) {
  return useInfiniteQuery({
    queryKey: documentKeys.shelf(shelfId, q),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        apiClient.GET("/shelves/{shelf_id}/documents", {
          params: {
            path: { shelf_id: shelfId },
            query: { limit: PAGE_SIZE, cursor: pageParam, ...(q ? { q } : {}) },
          },
        }),
      ),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    refetchInterval: (query) => pollWhileBusy(query.state.data),
  });
}

export function useSearchDocuments(q: string) {
  return useInfiniteQuery({
    queryKey: documentKeys.search(q),
    enabled: q.length > 0,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        apiClient.GET("/search", { params: { query: { limit: PAGE_SIZE, cursor: pageParam, q } } }),
      ),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    refetchInterval: (query) => pollWhileBusy(query.state.data),
  });
}

/** Anything that changes a book can change shelf counts and chat citations, so refresh broadly. */
function useRefreshAfter() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries();
}

export function useRenameDocument() {
  const refresh = useRefreshAfter();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      unwrap(apiClient.PATCH("/documents/{id}", { params: { path: { id } }, body: { name } })),
    onSuccess: refresh,
  });
}

export function useMoveDocument() {
  const refresh = useRefreshAfter();
  return useMutation({
    mutationFn: ({ id, shelfId }: { id: string; shelfId: string }) =>
      unwrap(
        apiClient.PATCH("/documents/{id}", {
          params: { path: { id } },
          body: { shelf_id: shelfId },
        }),
      ),
    onSuccess: refresh,
  });
}

export function useDeleteDocument() {
  const refresh = useRefreshAfter();
  return useMutation({
    mutationFn: (id: string) =>
      unwrap(apiClient.DELETE("/documents/{id}", { params: { path: { id } } })),
    onSuccess: refresh,
  });
}

export function useRetryDocument() {
  const refresh = useRefreshAfter();
  return useMutation({
    mutationFn: (id: string) =>
      unwrap(apiClient.POST("/documents/{id}/retry", { params: { path: { id } } })),
    onSuccess: refresh,
  });
}

/** Saves the original file to the person's computer. */
export function useDownloadDocument() {
  return useMutation({
    mutationFn: async (document: Document) => {
      const { url } = await unwrap(
        apiClient.GET("/documents/{id}/download-url", { params: { path: { id: document.id } } }),
      );
      const link = window.document.createElement("a");
      link.href = url;
      link.download = document.original_filename;
      link.click();
    },
  });
}

/** One book. Checks again every couple of seconds while it is still being read, so a book opened too early opens itself. */
export function useDocument(id: string) {
  return useQuery({
    queryKey: documentKeys.one(id),
    queryFn: () => unwrap(apiClient.GET("/documents/{id}", { params: { path: { id } } })),
    refetchInterval: (query) => {
      const document = query.state.data;
      return document && isBusy(document) ? POLL_MS : false;
    },
  });
}
