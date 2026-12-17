import {
  GoTrueClient,
  type AuthChangeEvent,
  type Session as SupabaseSession,
} from "@supabase/auth-js";
import type { AuthAdapter, Session } from "./adapter";
import { AuthError } from "./errors";
import { useSession } from "./session-store";

/** The part of the Supabase client this adapter uses. Tests pass a small fake. */
export type AuthClient = Pick<
  GoTrueClient,
  | "getSession"
  | "signUp"
  | "verifyOtp"
  | "resend"
  | "signInWithPassword"
  | "signInWithOAuth"
  | "signOut"
  | "resetPasswordForEmail"
  | "updateUser"
  | "onAuthStateChange"
>;

export interface SupabaseConfig {
  /** `https://<project>.supabase.co`. Public by design. */
  url: string;
  /** The project's publishable key. Public by design; it is not the secret key. */
  publishableKey: string;
}

/** Makes the browser client. PKCE keeps tokens out of page addresses: only a short-lived code is ever in one. */
export function createAuthClient({ url, publishableKey }: SupabaseConfig): GoTrueClient {
  return new GoTrueClient({
    url: `${url.replace(/\/+$/, "")}/auth/v1`,
    headers: { apikey: publishableKey },
    flowType: "pkce",
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    storageKey: "kb-auth",
  });
}

function toSession(session: SupabaseSession | null): Session | null {
  if (!session) return null;
  const user = session.user;
  const name: unknown = user.user_metadata?.display_name ?? user.user_metadata?.full_name;
  return {
    userId: user.id,
    email: user.email ?? "",
    displayName: typeof name === "string" && name.trim() ? name : null,
    token: session.access_token,
  };
}

function failure(error: { code?: string | undefined; status?: number | undefined }): AuthError {
  switch (error.code) {
    case "invalid_credentials":
      return new AuthError("invalid_credentials", "Email or password is wrong.");
    case "email_not_confirmed":
      return new AuthError("email_not_verified", "Please confirm your email first.");
    case "user_already_exists":
    case "email_exists":
      return new AuthError("email_taken", "An account with this email may already exist.");
    case "otp_expired":
    case "validation_failed":
    case "flow_state_not_found":
    case "flow_state_expired":
      return new AuthError("invalid_code", "That code isn't right.");
    default:
      // Includes rate limits and outages. The person only needs to know it is not their mistake.
      return new AuthError("auth_unavailable", "Sign-in is not available right now.");
  }
}

function needSession(session: SupabaseSession | null): Session {
  const mapped = toSession(session);
  if (!mapped) throw new AuthError("auth_unavailable", "Sign-in is not available right now.");
  return mapped;
}

export function createSupabaseAuthAdapter(client: AuthClient): AuthAdapter {
  let leaving = false;
  // Keep the token the API calls use current when Supabase renews it or the person signs out elsewhere.
  client.onAuthStateChange((event: AuthChangeEvent, session) => {
    const store = useSession.getState();
    if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
      const next = toSession(session);
      if (next && store.status === "signed-in") store.setSession(next);
    } else if (event === "SIGNED_OUT" && !leaving && store.status === "signed-in") {
      store.expire();
    }
  });

  return {
    async getSession() {
      const { data, error } = await client.getSession();
      if (error) return null;
      return toSession(data.session);
    },

    async signUp({ email, password, displayName }) {
      const { error } = await client.signUp({
        email,
        password,
        options: { data: { display_name: displayName } },
      });
      if (error) throw failure(error);
    },

    async verifyEmail({ email, code }) {
      const { data, error } = await client.verifyOtp({ email, token: code.trim(), type: "email" });
      if (error) throw failure(error);
      return needSession(data.session);
    },

    async resendCode(email) {
      const { error } = await client.resend({ type: "signup", email });
      if (error) throw failure(error);
    },

    async signIn({ email, password }) {
      const { data, error } = await client.signInWithPassword({ email, password });
      if (error) throw failure(error);
      return needSession(data.session);
    },

    async signInWithGoogle() {
      const { error } = await client.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/` },
      });
      if (error) throw failure(error);
      // The browser is leaving for Google. When it comes back the page starts fresh and picks the session up.
      return new Promise<Session>(() => undefined);
    },

    async signOut() {
      // Signing out by choice is not "your session ended".
      leaving = true;
      try {
        await client.signOut({ scope: "local" });
      } finally {
        leaving = false;
      }
    },

    async requestPasswordReset(email) {
      // Same answer whether or not the address has an account, so the screen never reveals it.
      await client.resetPasswordForEmail(email).catch(() => undefined);
    },

    async resetPassword({ email, code, password }) {
      const verified = await client.verifyOtp({ email, token: code.trim(), type: "recovery" });
      if (verified.error) throw failure(verified.error);
      const updated = await client.updateUser({ password });
      if (updated.error) throw failure(updated.error);
      // The person signs in again with the new password.
      await client.signOut({ scope: "local" });
    },
  };
}
