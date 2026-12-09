"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { ListSkeleton } from "@/components/loading-state";
import { safeNextPath } from "@/lib/auth/next-path";
import { useSession } from "@/lib/auth/session-store";
import { authLink } from "./auth-links";

function Checking() {
  return (
    <div className="mx-auto max-w-md p-8">
      <ListSkeleton rows={2} label="Checking your sign-in" />
    </div>
  );
}

/** Shows its children only to signed-in people; everyone else is sent to sign in and brought back. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const status = useSession((state) => state.status);
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (status === "loading" || status === "signed-in") return;
    queryClient.clear();
    if (status === "left" || status === "deleted") {
      router.replace(status === "left" ? "/sign-in" : "/sign-up");
      return;
    }
    const here = `${pathname}${window.location.search}`;
    const target = authLink("/sign-in", { next: here });
    router.replace(status === "expired" ? `${target}&expired=1` : target);
  }, [status, router, pathname, queryClient]);

  return status === "signed-in" ? children : <Checking />;
}

/** The sign-in screens: people who are already signed in go on to where they were heading. */
export function GuestOnly({ children }: { children: ReactNode }) {
  const status = useSession((state) => state.status);
  const router = useRouter();
  const next = useSearchParams().get("next");
  const queryClient = useQueryClient();

  useEffect(() => {
    if (status !== "signed-in") return;
    queryClient.clear();
    router.replace(safeNextPath(next));
  }, [status, next, router, queryClient]);

  return status === "loading" || status === "signed-in" ? <Checking /> : children;
}
