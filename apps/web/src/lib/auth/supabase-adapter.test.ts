import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "./errors";
import { useSession } from "./session-store";
import { createSupabaseAuthAdapter, type AuthClient } from "./supabase-adapter";

const user = { id: "u1", email: "a@b.co", user_metadata: { display_name: "Ada" } };
const supabaseSession = { access_token: "tok", user };

function fakeClient(overrides: Record<string, unknown> = {}) {
  let listener: ((event: string, session: unknown) => void) | undefined;
  const client = {
    getSession: vi.fn().mockResolvedValue({ data: { session: supabaseSession }, error: null }),
    signUp: vi.fn().mockResolvedValue({ data: {}, error: null }),
    verifyOtp: vi.fn().mockResolvedValue({ data: { session: supabaseSession }, error: null }),
    resend: vi.fn().mockResolvedValue({ data: {}, error: null }),
    signInWithPassword: vi
      .fn()
      .mockResolvedValue({ data: { session: supabaseSession }, error: null }),
    signInWithOAuth: vi.fn().mockResolvedValue({ data: {}, error: null }),
    signOut: vi.fn().mockResolvedValue({ error: null }),
    resetPasswordForEmail: vi.fn().mockResolvedValue({ data: {}, error: null }),
    updateUser: vi.fn().mockResolvedValue({ data: {}, error: null }),
    onAuthStateChange: vi.fn((cb: (event: string, session: unknown) => void) => {
      listener = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }),
    ...overrides,
  };
  return {
    client: client as unknown as AuthClient,
    raw: client,
    emit: (e: string, s: unknown) => listener?.(e, s),
  };
}

afterEach(() => useSession.getState().clear());

describe("Supabase sign-in adapter", () => {
  it("returns the saved session with the access token", async () => {
    const { client } = fakeClient();
    expect(await createSupabaseAuthAdapter(client).getSession()).toEqual({
      userId: "u1",
      email: "a@b.co",
      displayName: "Ada",
      token: "tok",
    });
  });

  it("returns null when there is no session or it cannot be read", async () => {
    const none = fakeClient({
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    });
    expect(await createSupabaseAuthAdapter(none.client).getSession()).toBeNull();
    const broken = fakeClient({
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: { code: "x" } }),
    });
    expect(await createSupabaseAuthAdapter(broken.client).getSession()).toBeNull();
  });

  it("sends the display name when signing up", async () => {
    const { client, raw } = fakeClient();
    await createSupabaseAuthAdapter(client).signUp({
      email: "a@b.co",
      password: "pw",
      displayName: "Ada",
    });
    expect(raw.signUp).toHaveBeenCalledWith({
      email: "a@b.co",
      password: "pw",
      options: { data: { display_name: "Ada" } },
    });
  });

  it.each([
    ["invalid_credentials", "invalid_credentials"],
    ["email_not_confirmed", "email_not_verified"],
    ["user_already_exists", "email_taken"],
    ["otp_expired", "invalid_code"],
    ["over_email_send_rate_limit", "auth_unavailable"],
    [undefined, "auth_unavailable"],
  ])("maps %s to %s", async (supabaseCode, ours) => {
    const { client } = fakeClient({
      signInWithPassword: vi
        .fn()
        .mockResolvedValue({ data: {}, error: { code: supabaseCode, status: 400 } }),
    });
    await expect(
      createSupabaseAuthAdapter(client).signIn({ email: "a@b.co", password: "x" }),
    ).rejects.toMatchObject({
      name: "AuthError",
      code: ours,
    });
  });

  it("checks the emailed code as an email code and trims it", async () => {
    const { client, raw } = fakeClient();
    await createSupabaseAuthAdapter(client).verifyEmail({ email: "a@b.co", code: " 123456 " });
    expect(raw.verifyOtp).toHaveBeenCalledWith({ email: "a@b.co", token: "123456", type: "email" });
  });

  it("fails clearly when a verified code gives no session", async () => {
    const { client } = fakeClient({
      verifyOtp: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    });
    await expect(
      createSupabaseAuthAdapter(client).verifyEmail({ email: "a@b.co", code: "1" }),
    ).rejects.toBeInstanceOf(AuthError);
  });

  it("never reveals whether an address has an account", async () => {
    const { client } = fakeClient({
      resetPasswordForEmail: vi.fn().mockRejectedValue(new Error("boom")),
    });
    await expect(
      createSupabaseAuthAdapter(client).requestPasswordReset("x@y.co"),
    ).resolves.toBeUndefined();
  });

  it("resets a password with the recovery code, then signs out locally", async () => {
    const { client, raw } = fakeClient();
    await createSupabaseAuthAdapter(client).resetPassword({
      email: "a@b.co",
      code: "111",
      password: "new-pw",
    });
    expect(raw.verifyOtp).toHaveBeenCalledWith({ email: "a@b.co", token: "111", type: "recovery" });
    expect(raw.updateUser).toHaveBeenCalledWith({ password: "new-pw" });
    expect(raw.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("stops the reset when the code is wrong", async () => {
    const { client, raw } = fakeClient({
      verifyOtp: vi.fn().mockResolvedValue({ data: {}, error: { code: "otp_expired" } }),
    });
    await expect(
      createSupabaseAuthAdapter(client).resetPassword({
        email: "a@b.co",
        code: "1",
        password: "new-pw",
      }),
    ).rejects.toMatchObject({ code: "invalid_code" });
    expect(raw.updateUser).not.toHaveBeenCalled();
  });

  it("goes to Google with the PKCE flow and never answers on this page", async () => {
    const { client, raw } = fakeClient();
    const pending = createSupabaseAuthAdapter(client).signInWithGoogle();
    const settled = vi.fn();
    void pending.then(settled, settled);
    await Promise.resolve();
    expect(raw.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/` },
    });
    expect(settled).not.toHaveBeenCalled();
  });

  it("keeps the API token current when Supabase renews it", () => {
    const { client, emit } = fakeClient();
    createSupabaseAuthAdapter(client);
    useSession
      .getState()
      .setSession({ userId: "u1", email: "a@b.co", displayName: null, token: "old" });
    emit("TOKEN_REFRESHED", { access_token: "new", user });
    expect(useSession.getState().session?.token).toBe("new");
  });

  it("shows the session ended when signed out from elsewhere", () => {
    const { client, emit } = fakeClient();
    createSupabaseAuthAdapter(client);
    useSession
      .getState()
      .setSession({ userId: "u1", email: "a@b.co", displayName: null, token: "t" });
    emit("SIGNED_OUT", null);
    expect(useSession.getState().status).toBe("expired");
  });
});
