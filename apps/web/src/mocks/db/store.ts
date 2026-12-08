import { createIdbPersistence, createMemoryPersistence, type Persistence } from "./persistence";
import { createEmptyDb, createSeedDb } from "./seed";
import { DB_VERSION, type MockDb } from "./types";

let persistence: Persistence | null = null;
let dbPromise: Promise<MockDb> | null = null;

export function getPersistence(): Persistence {
  persistence ??=
    typeof indexedDB === "undefined" ? createMemoryPersistence() : createIdbPersistence();
  return persistence;
}

/** Swaps the storage and forgets what was loaded. Tests use this to start clean. */
export function setPersistence(next: Persistence | null): void {
  persistence = next;
  dbPromise = null;
}

/** The mock database. Loaded once, then changed in place; call `commit()` after changing it. */
export function getDb(): Promise<MockDb> {
  dbPromise ??= (async () => {
    const saved = await getPersistence().loadDb();
    if (saved?.version === DB_VERSION) return saved;
    const fresh = createSeedDb();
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
