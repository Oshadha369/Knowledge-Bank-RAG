import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryPersistence } from "./persistence";
import { createSeedDb, SEED } from "./seed";
import { commit, getDb, resetDb, setPersistence } from "./store";
import { DB_VERSION } from "./types";

let persistence = createMemoryPersistence();
beforeEach(() => {
  persistence = createMemoryPersistence();
  setPersistence(persistence);
});

describe("the mock database", () => {
  it("starts from the sample data", async () => {
    const db = await getDb();
    expect(db.shelves).toHaveLength(4);
    expect(db.documents).toHaveLength(7);
    expect(db.chats).toHaveLength(2);
  });

  it("keeps committed changes across a reload", async () => {
    const db = await getDb();
    const [shelf] = db.shelves;
    if (!shelf) throw new Error("no shelf");
    shelf.name = "Renamed";
    await commit();
    setPersistence(persistence); // like reloading the page: forget memory, keep storage
    expect((await getDb()).shelves[0]?.name).toBe("Renamed");
  });

  it("forgets changes that were never committed", async () => {
    const [shelf] = (await getDb()).shelves;
    if (!shelf) throw new Error("no shelf");
    shelf.name = "Never saved";
    setPersistence(persistence);
    expect((await getDb()).shelves[0]?.name).toBe("Biology");
  });

  it("starts again from the sample data when stored data has an old format", async () => {
    await persistence.saveDb({
      ...createSeedDb(),
      version: (DB_VERSION + 1) as typeof DB_VERSION,
      shelves: [],
    });
    setPersistence(persistence);
    expect((await getDb()).shelves).toHaveLength(4);
  });

  it("resets to the samples, or to an empty account, and removes uploaded files", async () => {
    await persistence.putFile("f", new Blob(["x"]));
    (await getDb()).shelves.length = 0;
    await resetDb();
    expect((await getDb()).shelves).toHaveLength(4);
    expect(await persistence.getFile("f")).toBeUndefined();

    await resetDb({ empty: true });
    const empty = await getDb();
    expect(empty.shelves).toEqual([]);
    expect(empty.profile.email).toBe("reader@example.com");
  });
});

describe("the seed data", () => {
  it("uses stable ids and refers only to things that exist", () => {
    const db = createSeedDb();
    const shelfIds = new Set(db.shelves.map((s) => s.id));
    const docIds = new Set(db.documents.map((d) => d.id));
    expect(db.documents.every((d) => shelfIds.has(d.shelf_id))).toBe(true);
    expect(db.highlights.every((h) => docIds.has(h.document_id))).toBe(true);
    expect(db.bookmarks.every((b) => docIds.has(b.document_id))).toBe(true);
    expect(db.messages.every((m) => db.chats.some((c) => c.id === m.chat_id))).toBe(true);
    expect(SEED.shelves.biology).toBe("00000000-0000-4000-8000-000000000010");
  });

  it("covers every document state the UI must show", () => {
    expect(new Set(createSeedDb().documents.map((d) => d.status))).toEqual(
      new Set(["ready", "processing", "failed"]),
    );
  });
});
