import { create } from "zustand";
import { getAuthAdapter, type Session } from "./adapter";

/** `left` is signing out by choice; `expired` is being signed out by the server. */
type Status = "loading" | "signed-in" | "signed-out" | "left" | "deleted" | "expired";

interface SessionState {
  status: Status;
  session: Session | null;
  setSession: (session: Session) => void;
  /** No saved session at start-up. */
  clear: () => void;
  /** Signed out by choice. */
  leave: () => void;
  /** The account was deleted. */
  deleted: () => void;
  /** The server said the session is no longer valid. */
  expire: () => void;
}

export const useSession = create<SessionState>()((set) => ({
  status: "loading",
  session: null,
  setSession: (session) => set({ status: "signed-in", session }),
  clear: () => set({ status: "signed-out", session: null }),
  leave: () => set({ status: "left", session: null }),
  deleted: () => set({ status: "deleted", session: null }),
  expire: () => set({ status: "expired", session: null }),
}));

/** Reads the saved session once at start-up. */
export async function loadSession(): Promise<void> {
  try {
    const session = await getAuthAdapter().getSession();
    if (session) useSession.getState().setSession(session);
    else useSession.getState().clear();
  } catch {
    useSession.getState().clear();
  }
}

export function getAccessToken(): string | null {
  return useSession.getState().session?.token ?? null;
}
