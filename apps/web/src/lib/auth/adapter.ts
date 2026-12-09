import { AuthError } from "./errors";

/** Who is signed in. `token` goes in the Authorization header; it is never put in a URL. */
export interface Session {
  userId: string;
  email: string;
  displayName: string | null;
  token: string;
}

/**
 * Everything the app needs from the sign-in system, behind one small door (P-08). In sample mode the
 * mock implements it; later a Supabase implementation takes its place without any screen changing.
 */
export interface AuthAdapter {
  /** The saved session, or null when signed out or expired. */
  getSession(): Promise<Session | null>;
  /** Creates an account. It must be verified with the emailed code before it can sign in. */
  signUp(input: { email: string; password: string; displayName: string }): Promise<void>;
  /** Checks the emailed code, then signs in. */
  verifyEmail(input: { email: string; code: string }): Promise<Session>;
  resendCode(email: string): Promise<void>;
  signIn(input: { email: string; password: string }): Promise<Session>;
  signInWithGoogle(): Promise<Session>;
  signOut(): Promise<void>;
  /** Always succeeds, so the answer never reveals whether an email has an account. */
  requestPasswordReset(email: string): Promise<void>;
  resetPassword(input: { email: string; code: string; password: string }): Promise<void>;
}

let adapter: AuthAdapter | null = null;

export function setAuthAdapter(next: AuthAdapter | null): void {
  adapter = next;
}

export function getAuthAdapter(): AuthAdapter {
  if (!adapter) {
    throw new AuthError("auth_unavailable", "Sign-in is not available yet.");
  }
  return adapter;
}
