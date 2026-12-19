"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setAuthAdapter } from "@/lib/auth/adapter";
import { loadSession } from "@/lib/auth/session-store";
import { createAuthClient, createSupabaseAuthAdapter } from "@/lib/auth/supabase-adapter";
import { env, isMockMode } from "@/lib/env";
import { makeQueryClient } from "@/lib/query/query-client";

/**
 * In mock mode, holds back the app until the mock API is running, so no request goes out
 * before MSW can answer it.
 */
function MockGate({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(!isMockMode);

  useEffect(() => {
    if (!isMockMode) return;
    let cancelled = false;
    void import("@/mocks/start")
      .then((module) => module.startMocking())
      .then(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return ready ? children : null;
}

let realAdapterStarted = false;

/** Reads the saved sign-in once, after the mock (if any) has set up its sign-in system. */
function SessionLoader() {
  useEffect(() => {
    if (!isMockMode) {
      // Real mode: sign in with Supabase. Without its settings the sign-in screens say it is unavailable.
      const {
        NEXT_PUBLIC_SUPABASE_URL: url,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
      } = env;
      if (url && publishableKey && !realAdapterStarted) {
        // Once only: two clients on the same storage would fight over the saved session.
        realAdapterStarted = true;
        setAuthAdapter(createSupabaseAuthAdapter(createAuthClient({ url, publishableKey })));
      }
    }
    void loadSession();
  }, []);
  return null;
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(makeQueryClient);
  return (
    <MockGate>
      <QueryClientProvider client={queryClient}>
        <SessionLoader />
        <TooltipProvider delayDuration={300}>{children}</TooltipProvider>
        <Toaster position="bottom-right" />
      </QueryClientProvider>
    </MockGate>
  );
}
