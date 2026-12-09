"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { notify } from "@/components/notify";
import { getAuthAdapter } from "@/lib/auth/adapter";
import { useSession } from "@/lib/auth/session-store";

export function useSignOut(): () => Promise<void> {
  const router = useRouter();
  const queryClient = useQueryClient();
  return async () => {
    try {
      await getAuthAdapter().signOut();
    } catch (error) {
      notify.error(error);
      return;
    }
    useSession.getState().leave();
    queryClient.clear();
    router.replace("/sign-in");
  };
}
