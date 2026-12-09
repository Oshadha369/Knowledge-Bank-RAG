"use client";

import { useState } from "react";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import { getAuthAdapter } from "@/lib/auth/adapter";
import { useSession } from "@/lib/auth/session-store";

export function GoogleButton() {
  const [busy, setBusy] = useState(false);
  async function signIn() {
    setBusy(true);
    try {
      useSession.getState().setSession(await getAuthAdapter().signInWithGoogle());
    } catch (error) {
      notify.error(error);
      setBusy(false);
    }
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="lg"
      className="w-full"
      disabled={busy}
      onClick={() => void signIn()}
    >
      {busy ? "Opening Google…" : "Continue with Google"}
    </Button>
  );
}
