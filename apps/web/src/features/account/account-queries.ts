"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient, unwrap } from "@/lib/api/client";

export const accountKeys = { profile: ["account", "profile"] as const };

export function useProfile() {
  return useQuery({
    queryKey: accountKeys.profile,
    queryFn: () => unwrap(apiClient.GET("/me")),
  });
}

export function useUpdateName() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (displayName: string) =>
      unwrap(apiClient.PATCH("/me", { body: { display_name: displayName } })),
    onSuccess: (profile) => queryClient.setQueryData(accountKeys.profile, profile),
  });
}

export function useExportData() {
  return useMutation({ mutationFn: () => unwrap(apiClient.GET("/me/export")) });
}

export function useDeleteAccount() {
  return useMutation({
    mutationFn: (confirmation: "DELETE") =>
      unwrap(apiClient.DELETE("/me", { body: { confirmation } })),
  });
}
