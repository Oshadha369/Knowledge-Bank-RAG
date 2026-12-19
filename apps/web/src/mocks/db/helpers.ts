import type { components } from "@knowledge-bank/api-types";
import { controls } from "../controls";
import { problems } from "../http-problem";
import { getPersistence } from "./store";
import type { DocumentRow, MockDb, ShelfRow } from "./types";

type Schemas = components["schemas"];

export const STORAGE_LIMIT_BYTES = 1024 * 1024 * 1024;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const DAILY_QUESTION_LIMIT = 100;
export const FAILED_MESSAGE =
  "We couldn't read the text in this file. Try uploading a clearer copy.";

export const now = () => new Date().toISOString();

export function findShelf(db: MockDb, id: string): ShelfRow {
  const shelf = db.shelves.find((candidate) => candidate.id === id);
  if (!shelf) throw problems.notFound("shelf_not_found", "shelf");
  return shelf;
}

export function findDocument(db: MockDb, id: string): DocumentRow {
  const row = db.documents.find((candidate) => candidate.id === id);
  if (!row) throw problems.notFound("document_not_found", "document");
  return row;
}

export function findChat(db: MockDb, id: string): Schemas["Chat"] {
  const chat = db.chats.find((candidate) => candidate.id === id);
  if (!chat) throw problems.notFound("chat_not_found", "chat");
  return chat;
}

export function toShelf(db: MockDb, row: ShelfRow): Schemas["Shelf"] {
  return {
    ...row,
    document_count: db.documents.filter((document) => document.shelf_id === row.id).length,
  };
}

/** Drops the fields only the mock uses. */
export function toDocument(row: DocumentRow): Schemas["Document"] {
  return {
    id: row.id,
    shelf_id: row.shelf_id,
    name: row.name,
    original_filename: row.original_filename,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
    status: row.status,
    error_message: row.error_message,
    page_count: row.page_count,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** Moves finished documents from "processing" to "ready" or "failed". Returns true if any moved. */
export function settleDocuments(db: MockDb, at = Date.now()): boolean {
  let changed = false;
  for (const row of db.documents) {
    if (row.status !== "processing" || row.ready_at === null || at < row.ready_at) continue;
    row.ready_at = null;
    row.updated_at = now();
    if (row.will_fail) {
      row.status = "failed";
      row.error_message = FAILED_MESSAGE;
    } else {
      row.status = "ready";
      row.error_message = null;
      row.page_count = row.final_page_count ?? 1;
    }
    changed = true;
  }
  return changed;
}

export function startProcessing(row: DocumentRow): void {
  row.status = "processing";
  row.error_message = null;
  row.ready_at = Date.now() + controls.processingMs;
  row.updated_at = now();
}

export function storageUsed(db: MockDb): number {
  return db.documents.reduce((total, row) => total + row.size_bytes, 0);
}

export function questionsToday(db: MockDb): number {
  const today = new Date().toISOString().slice(0, 10);
  return db.questionTimes.filter((time) => time.startsWith(today)).length;
}

export function toProfile(db: MockDb): Schemas["Profile"] {
  return {
    ...db.profile,
    storage_used_bytes: storageUsed(db),
    storage_limit_bytes: STORAGE_LIMIT_BYTES,
    max_file_size_bytes: MAX_FILE_BYTES,
    questions_today: questionsToday(db),
    questions_daily_limit: DAILY_QUESTION_LIMIT,
  };
}

/**
 * Removes documents and everything that hangs off them. Chat messages stay, as the contract says:
 * their citations are marked unavailable and lose their quote.
 */
export async function removeDocuments(db: MockDb, ids: readonly string[]): Promise<void> {
  const gone = new Set(ids);
  if (gone.size === 0) return;
  db.documents = db.documents.filter((row) => !gone.has(row.id));
  db.highlights = db.highlights.filter((item) => !gone.has(item.document_id));
  db.bookmarks = db.bookmarks.filter((item) => !gone.has(item.document_id));
  db.notes = db.notes.filter((item) => item.document_id === null || !gone.has(item.document_id));
  for (const id of gone) delete db.readingStates[id];
  for (const message of db.messages) {
    message.mentioned_document_ids = message.mentioned_document_ids.filter((id) => !gone.has(id));
    for (const citation of message.citations) {
      if (gone.has(citation.document_id)) {
        citation.document_available = false;
        citation.quote = null;
      }
    }
  }
  await Promise.all([...gone].map((id) => getPersistence().deleteFile(id)));
}
