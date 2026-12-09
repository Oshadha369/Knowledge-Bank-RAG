import { clear, createStore, del, get, set } from "idb-keyval";
import type { MockDb } from "./types";

/** Where the mock keeps its data between page loads. Files are stored apart from the records. */
export interface Persistence {
  loadDb(): Promise<MockDb | undefined>;
  saveDb(db: MockDb): Promise<void>;
  putFile(id: string, file: Blob): Promise<void>;
  getFile(id: string): Promise<Blob | undefined>;
  deleteFile(id: string): Promise<void>;
  clear(): Promise<void>;
}

export function createIdbPersistence(name = "knowledge-bank-mock"): Persistence {
  const store = createStore(name, "kv");
  return {
    loadDb: () => get<MockDb>("db", store),
    saveDb: (db) => set("db", db, store),
    putFile: (id, file) => set(`file:${id}`, file, store),
    getFile: (id) => get<Blob>(`file:${id}`, store),
    deleteFile: (id) => del(`file:${id}`, store),
    clear: () => clear(store),
  };
}

/** For tests and for browsers without IndexedDB. Data lasts until the page closes. */
export function createMemoryPersistence(): Persistence {
  let db: MockDb | undefined;
  const files = new Map<string, Blob>();
  return {
    loadDb: async () => (db ? structuredClone(db) : undefined),
    saveDb: async (next) => {
      db = structuredClone(next);
    },
    putFile: async (id, file) => {
      files.set(id, file);
    },
    getFile: async (id) => files.get(id),
    deleteFile: async (id) => {
      files.delete(id);
    },
    clear: async () => {
      db = undefined;
      files.clear();
    },
  };
}
