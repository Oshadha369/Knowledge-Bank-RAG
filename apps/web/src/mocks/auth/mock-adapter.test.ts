import { beforeEach, describe, expect, it } from "vitest";
import { AuthError } from "@/lib/auth/errors";
import { SAMPLE_MODE_CODE } from "@/lib/auth/sample-mode";
import { useInstantControls } from "../controls";
import { createMemoryPersistence } from "../db/persistence";
import { getDb, getOpenAccount, setPersistence } from "../db/store";
import {
  DEMO_EMAIL,
  DEMO_PASSWORD,
  createMemoryAccountStorage,
  getAccounts,
  setAccountStorage,
} from "./accounts";
import { MOCK_SESSION_KEY, createMockAuthAdapter } from "./mock-adapter";

let auth = createMockAuthAdapter();

beforeEach(() => {
  setAccountStorage(createMemoryAccountStorage());
  setPersistence(createMemoryPersistence());
  useInstantControls();
  localStorage.clear();
  auth = createMockAuthAdapter();
});

async function failure(promise: Promise<unknown>): Promise<AuthError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AuthError);
  return error as AuthError;
}

describe("sample sign-in", () => {
  it("signs in the sample reader and opens their sample library", async () => {
    const session = await auth.signIn({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
    expect(session.email).toBe(DEMO_EMAIL);
    expect(session.token).not.toBe("");
    expect((await getDb()).shelves.length).toBeGreaterThan(0);
  });

  it("treats a wrong password and an unknown email the same way", async () => {
    expect((await failure(auth.signIn({ email: DEMO_EMAIL, password: "nope-nope" }))).code).toBe(
      "invalid_credentials",
    );
    expect(
      (await failure(auth.signIn({ email: "who@example.com", password: "whatever1" }))).code,
    ).toBe("invalid_credentials");
  });

  it("ignores letter case in the email", async () => {
    await auth.signIn({ email: "READER@Example.com", password: DEMO_PASSWORD });
  });

  it("never keeps a password, only a salted hash", async () => {
    const [demo] = await getAccounts();
    expect(JSON.stringify(demo)).not.toContain(DEMO_PASSWORD);
    expect(demo?.passwordHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("sign-up", () => {
  const input = { email: "New@Example.com", password: "a-long-password", displayName: "Nia" };

  it("needs the emailed code before the first sign-in", async () => {
    await auth.signUp(input);
    expect((await failure(auth.signIn(input))).code).toBe("email_not_verified");
    expect((await failure(auth.verifyEmail({ email: input.email, code: "000000" }))).code).toBe(
      "invalid_code",
    );
    const session = await auth.verifyEmail({ email: input.email, code: SAMPLE_MODE_CODE });
    expect(session.email).toBe("new@example.com");
    await auth.signOut();
    await auth.signIn(input);
  });

  it("starts a new account with an empty library of its own", async () => {
    await auth.signUp(input);
    await auth.verifyEmail({ email: input.email, code: SAMPLE_MODE_CODE });
    const db = await getDb();
    expect(db.shelves).toEqual([]);
    expect(db.profile.email).toBe("new@example.com");
    expect(getOpenAccount()?.email).toBe("new@example.com");
  });

  it("refuses an email that is taken", async () => {
    expect((await failure(auth.signUp({ ...input, email: DEMO_EMAIL }))).code).toBe("email_taken");
  });
});

describe("session", () => {
  it("is restored from the saved session, and gone after sign-out", async () => {
    await auth.signIn({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
    expect((await createMockAuthAdapter().getSession())?.email).toBe(DEMO_EMAIL);
    await auth.signOut();
    expect(await createMockAuthAdapter().getSession()).toBeNull();
  });

  it("is not restored once it has expired", async () => {
    const session = await auth.signIn({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
    localStorage.setItem(
      MOCK_SESSION_KEY,
      JSON.stringify({ ...session, expiresAt: Date.now() - 1000 }),
    );
    expect(await createMockAuthAdapter().getSession()).toBeNull();
  });

  it("is not restored from damaged data", async () => {
    localStorage.setItem(MOCK_SESSION_KEY, "{not json");
    expect(await auth.getSession()).toBeNull();
  });
});

describe("password reset", () => {
  it("changes the password with the right code", async () => {
    await auth.requestPasswordReset("nobody@example.com");
    expect(
      (
        await failure(
          auth.resetPassword({ email: DEMO_EMAIL, code: "111111", password: "brand-new-pass" }),
        )
      ).code,
    ).toBe("invalid_code");
    await auth.resetPassword({
      email: DEMO_EMAIL,
      code: SAMPLE_MODE_CODE,
      password: "brand-new-pass",
    });
    expect((await failure(auth.signIn({ email: DEMO_EMAIL, password: DEMO_PASSWORD }))).code).toBe(
      "invalid_credentials",
    );
    await auth.signIn({ email: DEMO_EMAIL, password: "brand-new-pass" });
  });
});

describe("Google", () => {
  it("signs in a verified Google account, the same one each time", async () => {
    const first = await auth.signInWithGoogle();
    await auth.signOut();
    const second = await auth.signInWithGoogle();
    expect(second.userId).toBe(first.userId);
  });
});
