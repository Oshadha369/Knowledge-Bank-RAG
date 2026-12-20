"use client";

import { useQuery } from "@tanstack/react-query";
import { apiClient, unwrap } from "@/lib/api/client";

export const modelUsageKeys = { status: ["model-status"] as const };

/** The usage report. Asked again every 30 seconds while the page is open and visible. */
export function useModelStatus() {
  return useQuery({
    queryKey: modelUsageKeys.status,
    queryFn: () => unwrap(apiClient.GET("/model-status")),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}
