import type { AuthAdapter, Session } from "@/lib/auth/adapter";
import { AuthError } from "@/lib/auth/errors";
import { SAMPLE_MODE_CODE } from "@/lib/auth/sample-mode";
import { controls, sleep } from "../controls";
import { openAccount } from "../db/store";
import {
  GOOGLE_EMAIL,
  findAccount,
  getAccounts,
  makeAccount,
  passwordMatches,
  saveAccounts,
  type MockAccount,
} from "./accounts";

export const MOCK_SESSION_KEY = "kb-mock-session";
const SESSION_HOURS = 8;

interface SavedSession extends Session {
  expiresAt: number;
}

async function pause(): Promise<void> {
  const [min, max] = controls.latencyMs;
  await sleep(min + Math.random() * Math.max(0, max - min));
}

function start(account: MockAccount): Session {
  const session: Session = {
    userId: account.id,
    email: account.email,
    displayName: account.displayName,
    token: crypto.randomUUID(),
  };
  const saved: SavedSession = { ...session, expiresAt: Date.now() + SESSION_HOURS * 3_600_000 };
  localStorage.setItem(MOCK_SESSION_KEY, JSON.stringify(saved));
  openAccount({ id: account.id, email: account.email, displayName: account.displayName });
  return session;
}

function readSaved(): SavedSession | null {
  try {
    const raw = localStorage.getItem(MOCK_SESSION_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<SavedSession>;
    if (
      typeof value.userId === "string" &&
      typeof value.email === "string" &&
      typeof value.token === "string" &&
      typeof value.expiresAt === "number"
    ) {
      return { ...value, displayName: value.displayName ?? null } as SavedSession;
    }
  } catch {
    // A damaged saved session is the same as none.
  }
  return null;
}

/** Sample sign-in. Nothing here is secure and no email is sent: the code is always the same. */
export function createMockAuthAdapter(): AuthAdapter {
  return {
    async getSession() {
      const saved = readSaved();
      if (!saved || saved.expiresAt <= Date.now()) return null;
      const account = (await getAccounts()).find((candidate) => candidate.id === saved.userId);
      if (!account?.verified) return null;
      openAccount({ id: account.id, email: account.email, displayName: account.displayName });
      return {
        userId: account.id,
        email: account.email,
        displayName: account.displayName,
        token: saved.token,
      };
    },

    async signUp({ email, password, displayName }) {
      await pause();
      if (await findAccount(email)) {
        throw new AuthError("email_taken", "An account with this email may already exist.");
      }
      (await getAccounts()).push(
        await makeAccount({ email, password, displayName, verified: false }),
      );
      await saveAccounts();
    },

    async verifyEmail({ email, code }) {
      await pause();
      const account = await findAccount(email);
      if (!account || code.trim() !== SAMPLE_MODE_CODE) {
        throw new AuthError("invalid_code", "That code isn't right.");
      }
      account.verified = true;
      await saveAccounts();
      return start(account);
    },

    async resendCode() {
      await pause();
    },

    async signIn({ email, password }) {
      await pause();
      const account = await findAccount(email);
      if (!account || !(await passwordMatches(account, password))) {
        throw new AuthError("invalid_credentials", "Email or password is wrong.");
      }
      if (!account.verified) {
        throw new AuthError("email_not_verified", "Please confirm your email first.");
      }
      return start(account);
    },

    async signInWithGoogle() {
      await pause();
      let account = await findAccount(GOOGLE_EMAIL);
      if (!account) {
        account = await makeAccount({
          email: GOOGLE_EMAIL,
          password: crypto.randomUUID(),
          displayName: "Google Reader",
          verified: true,
        });
        (await getAccounts()).push(account);
        await saveAccounts();
      }
      return start(account);
    },

    async signOut() {
      localStorage.removeItem(MOCK_SESSION_KEY);
    },

    async requestPasswordReset() {
      await pause();
    },

    async resetPassword({ email, code, password }) {
      await pause();
      const account = await findAccount(email);
      if (!account || code.trim() !== SAMPLE_MODE_CODE) {
        throw new AuthError("invalid_code", "That code isn't right.");
      }
      const replacement = await makeAccount({ ...account, password, verified: account.verified });
      account.salt = replacement.salt;
      account.passwordHash = replacement.passwordHash;
      await saveAccounts();
    },
  };
}
