"use client";

import { useQuery } from "@tanstack/react-query";
import { apiClient, unwrap } from "@/lib/api/client";
import type { ReadingState } from "@/lib/api/types";
import type { ZoomSetting } from "./zoom";

export const viewerKeys = {
  url: (id: string) => ["viewer", "url", id] as const,
  state: (id: string) => ["viewer", "state", id] as const,
};

/**
 * The short-lived address of the pages. It is fetched once per visit: fetching it again would hand
 * the viewer a new address and make it reload the book.
 */
export function useViewUrl(id: string, enabled: boolean) {
  return useQuery({
    queryKey: viewerKeys.url(id),
    enabled,
    queryFn: () => unwrap(apiClient.GET("/documents/{id}/view-url", { params: { path: { id } } })),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** Where the person stopped last time. Read once per visit, so a stale copy never wins. */
export function useReadingState(id: string) {
  return useQuery({
    queryKey: viewerKeys.state(id),
    queryFn: () =>
      unwrap(apiClient.GET("/documents/{id}/reading-state", { params: { path: { id } } })),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function toZoomSetting(state: ReadingState): ZoomSetting {
  return { mode: state.zoom_mode, value: state.zoom };
}

export async function saveReadingState(
  id: string,
  page: number,
  zoom: number,
  mode: ZoomSetting["mode"],
) {
  await unwrap(
    apiClient.PUT("/documents/{id}/reading-state", {
      params: { path: { id } },
      body: { last_page: page, zoom, zoom_mode: mode },
    }),
  );
}
