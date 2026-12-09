"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient, unwrap } from "@/lib/api/client";
import type { Shelf, ShelfCreate, ShelfUpdate } from "@/lib/api/types";
import { applyShelfUpdate, sortShelves } from "./shelf-list";

export const shelfKeys = {
  all: ["shelves"] as const,
  list: () => [...shelfKeys.all, "list"] as const,
};

/** Every shelf, in sidebar order. A library has few shelves, so all pages are fetched together. */
async function fetchAllShelves(): Promise<Shelf[]> {
  const shelves: Shelf[] = [];
  let cursor: string | undefined;
  do {
    const page = await unwrap(
      apiClient.GET("/shelves", { params: { query: { limit: 100, cursor } } }),
    );
    shelves.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  return sortShelves(shelves);
}

export function useShelves() {
  return useQuery({ queryKey: shelfKeys.list(), queryFn: fetchAllShelves });
}

export function useCreateShelf() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ShelfCreate) => unwrap(apiClient.POST("/shelves", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: shelfKeys.all }),
  });
}

/** Rename or change the look. Waits for the server, because a duplicate name is an expected failure. */
export function useUpdateShelf() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, update }: { id: string; update: ShelfUpdate }) =>
      unwrap(
        apiClient.PATCH("/shelves/{shelf_id}", {
          params: { path: { shelf_id: id } },
          body: update,
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: shelfKeys.all }),
  });
}

/** Move a shelf up or down. Shown at once, and rolled back if the server refuses. */
export function useMoveShelf() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, position }: { id: string; position: number }) =>
      unwrap(
        apiClient.PATCH("/shelves/{shelf_id}", {
          params: { path: { shelf_id: id } },
          body: { position },
        }),
      ),
    onMutate: async ({ id, position }) => {
      await queryClient.cancelQueries({ queryKey: shelfKeys.list() });
      const before = queryClient.getQueryData<Shelf[]>(shelfKeys.list());
      if (before) {
        queryClient.setQueryData(shelfKeys.list(), applyShelfUpdate(before, id, { position }));
      }
      return { before };
    },
    onError: (_error, _variables, context) => {
      if (context?.before) queryClient.setQueryData(shelfKeys.list(), context.before);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: shelfKeys.all }),
  });
}

/** Deletes the shelf and its books. Waits for the server. */
export function useDeleteShelf() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      unwrap(apiClient.DELETE("/shelves/{shelf_id}", { params: { path: { shelf_id: id } } })),
    onSuccess: () => queryClient.invalidateQueries(),
  });
}
