import { createIdbPersistence, createMemoryPersistence, type Persistence } from "./persistence";
import { MOCK_USER_ID, createEmptyDb, createSeedDb } from "./seed";
import { DB_VERSION, type MockDb } from "./types";

export interface OpenAccount {
  id: string;
  email: string;
  displayName: string | null;
}

let persistence: Persistence | null = null;
let account: OpenAccount | null = null;
const memoryByAccount = new Map<string, Persistence>();
let dbPromise: Promise<MockDb> | null = null;

export function getPersistence(): Persistence {
  persistence ??=
    typeof indexedDB === "undefined" ? createMemoryPersistence() : createIdbPersistence();
  return persistence;
}

/** Swaps the storage and forgets what was loaded. Tests use this to start clean. */
export function setPersistence(next: Persistence | null): void {
  persistence = next;
  account = null;
  memoryByAccount.clear();
  dbPromise = null;
}

/** The account whose library the mock is serving, or null before anyone has signed in. */
export function getOpenAccount(): OpenAccount | null {
  return account;
}

/**
 * Switches the mock to one person's library. The sample reader keeps the sample data; every other
 * account starts empty and is kept apart in its own storage.
 */
export function openAccount(next: OpenAccount): void {
  account = next;
  if (typeof indexedDB === "undefined") {
    let existing = memoryByAccount.get(next.id);
    if (!existing) {
      existing = createMemoryPersistence();
      memoryByAccount.set(next.id, existing);
    }
    persistence = existing;
  } else {
    persistence = createIdbPersistence(
      next.id === MOCK_USER_ID ? undefined : `knowledge-bank-mock-${next.id}`,
    );
  }
  dbPromise = null;
}

function createFreshDb(): MockDb {
  if (!account || account.id === MOCK_USER_ID) return createSeedDb();
  const empty = createEmptyDb();
  empty.profile = {
    ...empty.profile,
    id: account.id,
    email: account.email,
    display_name: account.displayName,
  };
  return empty;
}

/** The mock database. Loaded once, then changed in place; call `commit()` after changing it. */
export function getDb(): Promise<MockDb> {
  dbPromise ??= (async () => {
    const saved = await getPersistence().loadDb();
    if (saved?.version === DB_VERSION) return saved;
    const fresh = createFreshDb();
    await getPersistence().saveDb(fresh);
    return fresh;
  })();
  return dbPromise;
}

export async function commit(): Promise<void> {
  await getPersistence().saveDb(await getDb());
}

/** Back to the sample data, or to a brand-new empty account. Uploaded files are removed. */
export async function resetDb(options: { empty?: boolean } = {}): Promise<void> {
  await getPersistence().clear();
  dbPromise = Promise.resolve(options.empty ? createEmptyDb() : createSeedDb());
  await commit();
}
