import { describe, expect, it } from "vitest";
import { ApiError, unwrap } from "@/lib/api/client";
import { controls } from "../controls";
import { SEED } from "../db/seed";
import { getDb } from "../db/store";
import { BASE_URL, setupMockApi } from "../test-utils";

const api = setupMockApi();
const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const doc = (id: string) => ({ params: { path: { id } } });

/** A tiny but countable PDF: two page objects. */
function fakePdf(): Blob {
  return new Blob(
    ["%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n2 0 obj\n<< /Type /Page >>\nendobj\n%%EOF"],
    { type: PDF },
  );
}

async function upload(
  filename: string,
  mime: string,
  file: Blob,
  shelf: string = SEED.shelves.biology,
) {
  const ticket = await unwrap(
    api.POST("/documents/upload-url", {
      body: { shelf_id: shelf, filename, mime_type: mime, size_bytes: file.size },
    }),
  );
  const put = await fetch(new URL(ticket.upload.url, BASE_URL), {
    method: "PUT",
    body: file,
    headers: ticket.upload.headers,
  });
  expect(put.ok).toBe(true);
  return ticket;
}

async function errorOf(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe("listing and searching", () => {
  it("lists a shelf's documents, newest first, with a name filter", async () => {
    const all = await unwrap(
      api.GET("/shelves/{shelf_id}/documents", {
        params: { path: { shelf_id: SEED.shelves.biology } },
      }),
    );
    expect(all.items.map((d) => d.name)).toEqual([
      "Cell Biology Lecture Slides",
      "Cell Biology Notes",
    ]);
    const filtered = await unwrap(
      api.GET("/shelves/{shelf_id}/documents", {
        params: { path: { shelf_id: SEED.shelves.biology }, query: { q: "NOTES" } },
      }),
    );
    expect(filtered.items.map((d) => d.name)).toEqual(["Cell Biology Notes"]);
  });

  it("searches across shelves by name, shelf and status", async () => {
    const byName = await unwrap(api.GET("/search", { params: { query: { q: "economics" } } }));
    expect(byName.items.map((d) => d.name).sort()).toEqual([
      "Economics Chapter 5",
      "Microeconomics Summary",
    ]);
    const failed = await unwrap(api.GET("/search", { params: { query: { status: "failed" } } }));
    expect(failed.items.map((d) => d.name)).toEqual(["Scanned Handout"]);
    const ready = await unwrap(
      api.GET("/search", {
        params: { query: { status: "ready", shelf_id: SEED.shelves.history } },
      }),
    );
    expect(ready.items.map((d) => d.name)).toEqual(["World History Overview"]);
  });

  it("rejects an unknown status filter", async () => {
    const error = await errorOf(
      unwrap(api.GET("/search", { params: { query: { status: "bogus" as never } } })),
    );
    expect(error.status).toBe(422);
  });

  it("shows the seeded states: ready, processing and failed with a reason", async () => {
    const processing = await unwrap(
      api.GET("/documents/{id}", doc(SEED.documents.economicsChapter)),
    );
    expect(processing).toMatchObject({ status: "processing", page_count: null });
    const failed = await unwrap(api.GET("/documents/{id}", doc(SEED.documents.scannedHandout)));
    expect(failed.status).toBe("failed");
    expect(failed.error_message).toBeTruthy();
  });
});

describe("upload", () => {
  it("goes uploading, then processing, then ready with the real page count", async () => {
    const ticket = await upload("lab.pdf", PDF, fakePdf());
    expect(ticket.document).toMatchObject({
      name: "lab",
      status: "uploading",
      shelf_id: SEED.shelves.biology,
    });
    expect(ticket.upload).toMatchObject({ method: "PUT", headers: { "Content-Type": PDF } });

    const completed = await unwrap(api.POST("/documents/{id}/complete", doc(ticket.document.id)));
    expect(completed.status).toBe("processing");

    const ready = await unwrap(api.GET("/documents/{id}", doc(ticket.document.id)));
    expect(ready).toMatchObject({ status: "ready", page_count: 2, error_message: null });
  });

  it("stays in processing for as long as the processing time says", async () => {
    controls.processingMs = 60_000;
    const ticket = await upload("slow.pdf", PDF, fakePdf());
    await unwrap(api.POST("/documents/{id}/complete", doc(ticket.document.id)));
    const current = await unwrap(api.GET("/documents/{id}", doc(ticket.document.id)));
    expect(current.status).toBe("processing");
    const error = await errorOf(
      unwrap(api.GET("/documents/{id}/view-url", doc(ticket.document.id))),
    );
    expect(error).toMatchObject({ status: 409, code: "document_not_ready" });
  });

  it("is safe to complete twice", async () => {
    const ticket = await upload("twice.pdf", PDF, fakePdf());
    await unwrap(api.POST("/documents/{id}/complete", doc(ticket.document.id)));
    const again = await unwrap(api.POST("/documents/{id}/complete", doc(ticket.document.id)));
    expect(again.id).toBe(ticket.document.id);
  });

  it("refuses to complete when no file arrived", async () => {
    const ticket = await unwrap(
      api.POST("/documents/upload-url", {
        body: {
          shelf_id: SEED.shelves.biology,
          filename: "ghost.pdf",
          mime_type: PDF,
          size_bytes: 10,
        },
      }),
    );
    const error = await errorOf(
      unwrap(api.POST("/documents/{id}/complete", doc(ticket.document.id))),
    );
    expect(error).toMatchObject({ status: 409, code: "upload_incomplete" });
  });

  it("fails a file whose name contains 'fail', then succeeds on retry", async () => {
    const ticket = await upload("will-fail.pdf", PDF, fakePdf());
    await unwrap(api.POST("/documents/{id}/complete", doc(ticket.document.id)));
    const failed = await unwrap(api.GET("/documents/{id}", doc(ticket.document.id)));
    expect(failed.status).toBe("failed");
    expect(failed.error_message).toBeTruthy();

    const retried = await unwrap(api.POST("/documents/{id}/retry", doc(ticket.document.id)));
    expect(retried.status).toBe("processing");
    const ready = await unwrap(api.GET("/documents/{id}", doc(ticket.document.id)));
    expect(ready.status).toBe("ready");
  });

  it("only retries documents that failed", async () => {
    const error = await errorOf(
      unwrap(api.POST("/documents/{id}/retry", doc(SEED.documents.cellBiology))),
    );
    expect(error).toMatchObject({ status: 409, code: "document_not_failed" });
  });

  it("rejects unsupported types, mismatched types and oversized files", async () => {
    const body = { shelf_id: SEED.shelves.biology, size_bytes: 100 };
    const unsupported = await errorOf(
      unwrap(
        api.POST("/documents/upload-url", {
          body: { ...body, filename: "run.exe", mime_type: "application/x-msdownload" },
        }),
      ),
    );
    expect(unsupported).toMatchObject({ status: 422, code: "unsupported_file_type" });
    const mismatch = await errorOf(
      unwrap(
        api.POST("/documents/upload-url", {
          body: { ...body, filename: "notes.pdf", mime_type: "text/plain" },
        }),
      ),
    );
    expect(mismatch.code).toBe("unsupported_file_type");
    const tooLarge = await errorOf(
      unwrap(
        api.POST("/documents/upload-url", {
          body: { ...body, filename: "big.pdf", mime_type: PDF, size_bytes: 51 * 1024 * 1024 },
        }),
      ),
    );
    expect(tooLarge).toMatchObject({ status: 422, code: "file_too_large" });
  });

  it("accepts every supported format", async () => {
    const types: [string, string][] = [
      ["a.pdf", PDF],
      ["a.docx", DOCX],
      ["a.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
      ["a.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
      ["a.txt", "text/plain"],
      ["a.md", "text/markdown"],
    ];
    for (const [filename, mime_type] of types) {
      const ticket = await unwrap(
        api.POST("/documents/upload-url", {
          body: { shelf_id: SEED.shelves.biology, filename, mime_type, size_bytes: 5 },
        }),
      );
      expect(ticket.document.status).toBe("uploading");
    }
  });

  it("refuses an upload to a shelf that does not exist", async () => {
    const error = await errorOf(
      unwrap(
        api.POST("/documents/upload-url", {
          body: {
            shelf_id: "00000000-0000-4000-8000-0000000000ff",
            filename: "a.pdf",
            mime_type: PDF,
            size_bytes: 5,
          },
        }),
      ),
    );
    expect(error).toMatchObject({ status: 404, code: "shelf_not_found" });
  });

  it("refuses an upload that would exceed the storage allowance", async () => {
    const db = await getDb();
    const sizes = [
      50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50,
    ];
    const first = db.documents[0];
    if (!first) throw new Error("no seed document");
    for (const [index, size] of sizes.entries()) {
      db.documents.push({
        ...first,
        id: `00000000-0000-4000-8000-9${String(index).padStart(11, "0")}`,
        size_bytes: size * 1024 * 1024,
      });
    }
    const error = await errorOf(
      unwrap(
        api.POST("/documents/upload-url", {
          body: {
            shelf_id: SEED.shelves.biology,
            filename: "one-more.pdf",
            mime_type: PDF,
            size_bytes: 40 * 1024 * 1024,
          },
        }),
      ),
    );
    expect(error).toMatchObject({ status: 403, code: "quota_exceeded" });
  });
});

describe("viewing and downloading", () => {
  it("serves a PDF for a sample document", async () => {
    const link = await unwrap(api.GET("/documents/{id}/view-url", doc(SEED.documents.cellBiology)));
    const response = await fetch(new URL(link.url, BASE_URL));
    expect(response.headers.get("Content-Type")).toBe(PDF);
    expect(new TextDecoder().decode((await response.arrayBuffer()).slice(0, 8))).toBe("%PDF-1.4");
  });

  it("shows non-PDF documents through a prepared PDF", async () => {
    const link = await unwrap(api.GET("/documents/{id}/view-url", doc(SEED.documents.studyGuide)));
    const response = await fetch(new URL(link.url, BASE_URL));
    expect(response.headers.get("Content-Type")).toBe(PDF);
  });

  it("serves an uploaded PDF back unchanged", async () => {
    const file = fakePdf();
    const ticket = await upload("mine.pdf", PDF, file);
    await unwrap(api.POST("/documents/{id}/complete", doc(ticket.document.id)));
    const link = await unwrap(api.GET("/documents/{id}/view-url", doc(ticket.document.id)));
    const body = await (await fetch(new URL(link.url, BASE_URL))).text();
    expect(body).toBe(await file.text());
  });

  it("downloads the original with its file name", async () => {
    const link = await unwrap(
      api.GET("/documents/{id}/download-url", doc(SEED.documents.cellSlides)),
    );
    const response = await fetch(new URL(link.url, BASE_URL));
    expect(response.headers.get("Content-Disposition")).toContain("cells-lecture.pptx");
  });

  it("still allows downloading a document that failed", async () => {
    const link = await unwrap(
      api.GET("/documents/{id}/download-url", doc(SEED.documents.scannedHandout)),
    );
    expect(link.url).toContain("/download");
  });
});

describe("changing and deleting", () => {
  it("renames a document and moves it to another shelf", async () => {
    const renamed = await unwrap(
      api.PATCH("/documents/{id}", {
        ...doc(SEED.documents.cellBiology),
        body: { name: "Osmosis notes" },
      }),
    );
    expect(renamed.name).toBe("Osmosis notes");
    const moved = await unwrap(
      api.PATCH("/documents/{id}", {
        ...doc(SEED.documents.cellBiology),
        body: { shelf_id: SEED.shelves.history },
      }),
    );
    expect(moved.shelf_id).toBe(SEED.shelves.history);
    const shelves = await unwrap(api.GET("/shelves"));
    expect(shelves.items.map((s) => s.document_count)).toEqual([1, 2, 3, 1]);
  });

  it("refuses to move a document to a missing shelf, and an empty change", async () => {
    const missing = await errorOf(
      unwrap(
        api.PATCH("/documents/{id}", {
          ...doc(SEED.documents.cellBiology),
          body: { shelf_id: "00000000-0000-4000-8000-0000000000ff" },
        }),
      ),
    );
    expect(missing.code).toBe("shelf_not_found");
    const empty = await errorOf(
      unwrap(api.PATCH("/documents/{id}", { ...doc(SEED.documents.cellBiology), body: {} })),
    );
    expect(empty.status).toBe(422);
  });

  it("deletes the document with its annotations, and keeps chat citations as 'unavailable'", async () => {
    const id = SEED.documents.cellBiology;
    await unwrap(api.DELETE("/documents/{id}", doc(id)));
    const error = await errorOf(unwrap(api.GET("/documents/{id}/highlights", doc(id))));
    expect(error.code).toBe("document_not_found");

    const db = await getDb();
    expect(db.highlights.some((h) => h.document_id === id)).toBe(false);
    expect(db.bookmarks.some((b) => b.document_id === id)).toBe(false);
    expect(db.notes.some((n) => n.document_id === id)).toBe(false);

    const messages = await unwrap(
      api.GET("/chats/{chat_id}/messages", { params: { path: { chat_id: SEED.chats.osmosis } } }),
    );
    const [asked, answered] = messages.items;
    expect(asked?.mentioned_document_ids).toEqual([]);
    expect(answered?.citations[0]).toMatchObject({
      document_id: id,
      document_available: false,
      quote: null,
    });
  });
});

describe("simulated trouble", () => {
  it("fails the next request on demand, once", async () => {
    controls.failNext = { status: 500, code: "internal_error", message: "Boom", remaining: 1 };
    const error = await errorOf(unwrap(api.GET("/shelves")));
    expect(error).toMatchObject({ status: 500, code: "internal_error", message: "Boom" });
    await expect(unwrap(api.GET("/shelves"))).resolves.toBeDefined();
  });

  it("can aim the failure at one address and leave the others alone", async () => {
    controls.failNext = {
      status: 503,
      code: "provider_unavailable",
      path: "/shelves",
      remaining: 1,
    };
    await expect(unwrap(api.GET("/me"))).resolves.toBeDefined();
    const error = await errorOf(unwrap(api.GET("/shelves")));
    expect(error).toMatchObject({ status: 503 });
    await expect(unwrap(api.GET("/shelves"))).resolves.toBeDefined();
  });
});
