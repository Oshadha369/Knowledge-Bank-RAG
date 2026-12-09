import { createStore, del, get, set } from "idb-keyval";
import { MOCK_USER_ID } from "../db/seed";

/** Sample accounts. Passwords are kept only as salted hashes, and these are not real accounts. */
export interface MockAccount {
  id: string;
  email: string;
  displayName: string | null;
  salt: string;
  passwordHash: string;
  verified: boolean;
  createdAt: string;
}

export const DEMO_EMAIL = "reader@example.com";
export const DEMO_PASSWORD = "reading-room-1";
export const GOOGLE_EMAIL = "google.reader@example.com";

async function hash(password: string, salt: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function makeAccount(input: {
  id?: string;
  email: string;
  password: string;
  displayName: string | null;
  verified: boolean;
}): Promise<MockAccount> {
  const salt = crypto.randomUUID();
  return {
    id: input.id ?? crypto.randomUUID(),
    email: input.email.trim().toLowerCase(),
    displayName: input.displayName,
    salt,
    passwordHash: await hash(input.password, salt),
    verified: input.verified,
    createdAt: new Date().toISOString(),
  };
}

export async function passwordMatches(account: MockAccount, password: string): Promise<boolean> {
  return (await hash(password, account.salt)) === account.passwordHash;
}

export interface AccountStorage {
  load(): Promise<MockAccount[] | undefined>;
  save(accounts: MockAccount[]): Promise<void>;
  clear(): Promise<void>;
}

export function createIdbAccountStorage(): AccountStorage {
  const store = createStore("knowledge-bank-mock-auth", "kv");
  return {
    load: () => get<MockAccount[]>("accounts", store),
    save: (accounts) => set("accounts", accounts, store),
    clear: () => del("accounts", store),
  };
}

export function createMemoryAccountStorage(): AccountStorage {
  let saved: MockAccount[] | undefined;
  return {
    load: async () => (saved ? structuredClone(saved) : undefined),
    save: async (accounts) => {
      saved = structuredClone(accounts);
    },
    clear: async () => {
      saved = undefined;
    },
  };
}

let storage: AccountStorage | null = null;
let loaded: Promise<MockAccount[]> | null = null;

function getStorage(): AccountStorage {
  storage ??=
    typeof indexedDB === "undefined" ? createMemoryAccountStorage() : createIdbAccountStorage();
  return storage;
}

/** Tests use this to start with clean accounts. */
export function setAccountStorage(next: AccountStorage | null): void {
  storage = next;
  loaded = null;
}

/** The accounts, with the sample reader always present the first time. */
export function getAccounts(): Promise<MockAccount[]> {
  loaded ??= (async () => {
    const saved = await getStorage().load();
    if (saved) return saved;
    const demo = await makeAccount({
      id: MOCK_USER_ID,
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
      displayName: "Sam Reader",
      verified: true,
    });
    await getStorage().save([demo]);
    return [demo];
  })();
  return loaded;
}

export async function saveAccounts(): Promise<void> {
  await getStorage().save(await getAccounts());
}

export async function findAccount(email: string): Promise<MockAccount | undefined> {
  const wanted = email.trim().toLowerCase();
  return (await getAccounts()).find((account) => account.email === wanted);
}

export async function removeAccount(id: string): Promise<void> {
  const accounts = await getAccounts();
  const index = accounts.findIndex((account) => account.id === id);
  if (index >= 0) accounts.splice(index, 1);
  await saveAccounts();
}

/** Back to just the sample reader. */
export async function resetAccounts(): Promise<void> {
  await getStorage().clear();
  loaded = null;
}
