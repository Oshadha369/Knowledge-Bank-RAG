import { HttpResponse } from "msw";
import {
  findDocument,
  findShelf,
  MAX_FILE_BYTES,
  now,
  removeDocuments,
  settleDocuments,
  startProcessing,
  STORAGE_LIMIT_BYTES,
  storageUsed,
  toDocument,
} from "../db/helpers";
import { commit, getDb, getPersistence } from "../db/store";
import type { DocumentRow, MockDb } from "../db/types";
import {
  API_PREFIX,
  integer,
  noContent,
  oneOf,
  paginate,
  param,
  readBody,
  route,
  text,
  uuid,
} from "../http";
import { ApiProblem, problems } from "../http-problem";
import { SAMPLE_DOCS, type SampleKey } from "../sample-docs/content";
import { buildPdf } from "../sample-docs/pdf-writer";

const PDF = "application/pdf";
const ALLOWED_TYPES: Record<string, readonly string[]> = {
  pdf: [PDF],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  pptx: ["application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  txt: ["text/plain"],
  md: ["text/markdown", "text/x-markdown", "text/plain"],
};
const STATUSES = ["uploading", "processing", "ready", "failed"] as const;
const NOT_READY_MESSAGE = "This book is still being prepared. Please try again in a moment.";

/** The prepared PDF that stands in for any document the mock cannot really convert. */
const FALLBACK_SAMPLE: SampleKey = "study-guide";

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot + 1).toLowerCase();
}

function nameWithoutExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return (dot > 0 ? filename.slice(0, dot) : filename).trim() || filename;
}

/** Counts pages by looking for page objects. Good enough for a mock; real PDFs may use packed objects. */
export async function countPdfPages(file: Blob): Promise<number> {
  const text = new TextDecoder("latin1").decode(await file.arrayBuffer());
  return Math.max(1, text.match(/\/Type\s*\/Page(?![s\w])/g)?.length ?? 1);
}

function byNewest(a: DocumentRow, b: DocumentRow): number {
  return b.created_at.localeCompare(a.created_at);
}

function matchesName(row: DocumentRow, q: string | null): boolean {
  return !q || row.name.toLowerCase().includes(q.trim().toLowerCase());
}

async function settledDb(): Promise<MockDb> {
  const db = await getDb();
  if (settleDocuments(db)) await commit();
  return db;
}

async function sampleResponse(key: SampleKey, filename?: string): Promise<Response> {
  const bytes = buildPdf(SAMPLE_DOCS[key]);
  return new HttpResponse(bytes, {
    headers: {
      "Content-Type": PDF,
      "Content-Length": String(bytes.length),
      ...(filename ? { "Content-Disposition": attachment(filename) } : {}),
    },
  });
}

function attachment(filename: string): string {
  return `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export const documentHandlers = [
  route.get("/shelves/:shelf_id/documents", async (info) => {
    const db = await settledDb();
    const shelf = findShelf(db, param(info, "shelf_id"));
    const url = new URL(info.request.url);
    const q = url.searchParams.get("q");
    const rows = db.documents
      .filter((row) => row.shelf_id === shelf.id && matchesName(row, q))
      .sort(byNewest);
    const page = paginate(rows, url);
    return HttpResponse.json({ ...page, items: page.items.map(toDocument) });
  }),

  route.get("/search", async ({ request }) => {
    const db = await settledDb();
    const url = new URL(request.url);
    const q = url.searchParams.get("q");
    const shelfId = url.searchParams.get("shelf_id");
    const status = oneOf(
      { status: url.searchParams.get("status") ?? undefined },
      "status",
      STATUSES,
    );
    const rows = db.documents
      .filter(
        (row) =>
          matchesName(row, q) &&
          (!shelfId || row.shelf_id === shelfId) &&
          (!status || row.status === status),
      )
      .sort(byNewest);
    const page = paginate(rows, url);
    return HttpResponse.json({ ...page, items: page.items.map(toDocument) });
  }),

  route.post("/documents/upload-url", async ({ request }) => {
    const body = await readBody(request);
    const shelfId = uuid(body, "shelf_id");
    const filename = text(body, "filename", { max: 255 });
    const mimeType = text(body, "mime_type", { max: 200 });
    const sizeBytes = integer(body, "size_bytes", { min: 1 });
    const db = await getDb();
    findShelf(db, shelfId);

    const allowed = ALLOWED_TYPES[extensionOf(filename)];
    if (!allowed?.includes(mimeType)) {
      throw new ApiProblem(
        422,
        "unsupported_file_type",
        "That file type isn't supported. Use PDF, Word, Excel, PowerPoint, TXT or Markdown.",
        { field: "filename" },
      );
    }
    if (sizeBytes > MAX_FILE_BYTES) {
      throw new ApiProblem(422, "file_too_large", "That file is too large. The limit is 50 MB.", {
        field: "size_bytes",
      });
    }
    if (storageUsed(db) + sizeBytes > STORAGE_LIMIT_BYTES) {
      throw problems.quota("You don't have enough storage left for that file.");
    }

    const timestamp = now();
    const isPdf = mimeType === PDF;
    const row: DocumentRow = {
      id: crypto.randomUUID(),
      shelf_id: shelfId,
      name: nameWithoutExtension(filename),
      original_filename: filename,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      status: "uploading",
      error_message: null,
      page_count: null,
      created_at: timestamp,
      updated_at: timestamp,
      // An uploaded PDF is shown as itself; other formats show a prepared PDF in its place.
      sample: isPdf ? null : FALLBACK_SAMPLE,
      ready_at: null,
      will_fail: /fail|corrupt/i.test(filename),
      final_page_count: null,
    };
    db.documents.push(row);
    await commit();
    return HttpResponse.json(
      {
        document: toDocument(row),
        upload: {
          url: `${API_PREFIX}/mock-storage/${row.id}`,
          method: "PUT" as const,
          headers: { "Content-Type": mimeType },
          expires_in: 600,
        },
      },
      { status: 201 },
    );
  }),

  // Stands in for the storage service that receives the file. Not part of the contract.
  route.put("/mock-storage/:id", async (info) => {
    const db = await getDb();
    const row = findDocument(db, param(info, "id"));
    if (row.status !== "uploading")
      throw problems.conflict("upload_closed", "This upload is already finished.");
    const file = await info.request.blob();
    if (file.size === 0) throw problems.validation("The file is empty.");
    await getPersistence().putFile(row.id, file);
    return new HttpResponse(null, { status: 200 });
  }),

  route.post("/documents/:id/complete", async (info) => {
    const db = await getDb();
    const row = findDocument(db, param(info, "id"));
    if (row.status === "uploading") {
      const file = await getPersistence().getFile(row.id);
      if (!file) {
        throw problems.conflict(
          "upload_incomplete",
          "We didn't receive the whole file. Please upload it again.",
        );
      }
      row.final_page_count =
        row.mime_type === PDF
          ? await countPdfPages(file)
          : SAMPLE_DOCS[FALLBACK_SAMPLE].pages.length;
      startProcessing(row);
      await commit();
    }
    return HttpResponse.json({ id: row.id, status: row.status }, { status: 202 });
  }),

  route.post("/documents/:id/retry", async (info) => {
    const db = await getDb();
    const row = findDocument(db, param(info, "id"));
    if (row.status !== "failed") {
      throw problems.conflict("document_not_failed", "Only a book that failed can be retried.");
    }
    row.will_fail = false;
    row.final_page_count ??= 3;
    startProcessing(row);
    await commit();
    return HttpResponse.json({ id: row.id, status: row.status }, { status: 202 });
  }),

  route.get("/documents/:id", async (info) => {
    const db = await settledDb();
    return HttpResponse.json(toDocument(findDocument(db, param(info, "id"))));
  }),

  route.patch("/documents/:id", async (info) => {
    const body = await readBody(info.request);
    const db = await getDb();
    const row = findDocument(db, param(info, "id"));
    const name = text(body, "name", { max: 200, required: false });
    const shelfId = uuid(body, "shelf_id", false);
    if (name === undefined && shelfId === undefined) {
      throw problems.validation("Send at least one thing to change.");
    }
    if (shelfId !== undefined) {
      findShelf(db, shelfId);
      row.shelf_id = shelfId;
    }
    if (name !== undefined) row.name = name;
    row.updated_at = now();
    await commit();
    return HttpResponse.json(toDocument(row));
  }),

  route.delete("/documents/:id", async (info) => {
    const db = await getDb();
    const row = findDocument(db, param(info, "id"));
    await removeDocuments(db, [row.id]);
    await commit();
    return noContent();
  }),

  route.get("/documents/:id/view-url", async (info) => {
    const db = await settledDb();
    const row = findDocument(db, param(info, "id"));
    if (row.status !== "ready") throw problems.conflict("document_not_ready", NOT_READY_MESSAGE);
    return HttpResponse.json({ url: `${API_PREFIX}/mock-storage/${row.id}/view`, expires_in: 300 });
  }),

  route.get("/documents/:id/download-url", async (info) => {
    const db = await settledDb();
    const row = findDocument(db, param(info, "id"));
    if (row.status === "uploading")
      throw problems.conflict("document_not_ready", NOT_READY_MESSAGE);
    return HttpResponse.json({
      url: `${API_PREFIX}/mock-storage/${row.id}/download`,
      expires_in: 300,
    });
  }),

  // The two "signed" URLs above lead here. Not part of the contract.
  route.get("/mock-storage/:id/view", async (info) => {
    const row = findDocument(await getDb(), param(info, "id"));
    const file = row.sample === null ? await getPersistence().getFile(row.id) : undefined;
    if (file)
      return new HttpResponse(await file.arrayBuffer(), { headers: { "Content-Type": PDF } });
    return sampleResponse(row.sample ?? FALLBACK_SAMPLE);
  }),

  route.get("/mock-storage/:id/download", async (info) => {
    const row = findDocument(await getDb(), param(info, "id"));
    const file = await getPersistence().getFile(row.id);
    if (file) {
      return new HttpResponse(await file.arrayBuffer(), {
        headers: {
          "Content-Type": row.mime_type,
          "Content-Disposition": attachment(row.original_filename),
        },
      });
    }
    // Sample documents have no real original; the prepared PDF is sent under the original name.
    return sampleResponse(row.sample ?? FALLBACK_SAMPLE, row.original_filename);
  }),
];
