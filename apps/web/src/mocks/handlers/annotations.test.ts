import { describe, expect, it } from "vitest";
import { ApiError, unwrap } from "@/lib/api/client";
import { SEED } from "../db/seed";
import { setupMockApi } from "../test-utils";

const api = setupMockApi();
const doc = (id: string) => ({ params: { path: { id } } });
const DOC = SEED.documents.cellBiology;
const rect = { x: 0.1, y: 0.2, w: 0.3, h: 0.02 };

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe("highlights", () => {
  it("lists the seeded highlights by page", async () => {
    const page = await unwrap(api.GET("/documents/{id}/highlights", doc(DOC)));
    expect(page.items.map((h) => h.page)).toEqual([2, 3]);
    expect(page.items[0]).toMatchObject({ color: "yellow", note: "Exam question" });
  });

  it("creates, recolors, annotates and deletes a highlight", async () => {
    const created = await unwrap(
      api.POST("/documents/{id}/highlights", {
        ...doc(DOC),
        body: { page: 1, rects: [rect], color: "pink", text_excerpt: "membrane" },
      }),
    );
    expect(created).toMatchObject({ page: 1, color: "pink", text_excerpt: "membrane", note: null });

    const params = { params: { path: { id: created.id } } };
    const changed = await unwrap(
      api.PATCH("/highlights/{id}", { ...params, body: { color: "blue", note: "Check" } }),
    );
    expect(changed).toMatchObject({ color: "blue", note: "Check" });
    const cleared = await unwrap(
      api.PATCH("/highlights/{id}", { ...params, body: { note: null } }),
    );
    expect(cleared.note).toBeNull();

    await unwrap(api.DELETE("/highlights/{id}", params));
    const page = await unwrap(api.GET("/documents/{id}/highlights", doc(DOC)));
    expect(page.items.some((h) => h.id === created.id)).toBe(false);
  });

  it("rejects bad rectangles, colors and pages", async () => {
    const bad = (body: object) =>
      failure(unwrap(api.POST("/documents/{id}/highlights", { ...doc(DOC), body: body as never })));
    expect((await bad({ page: 1, rects: [], color: "pink" })).status).toBe(422);
    expect((await bad({ page: 1, rects: [{ ...rect, x: 1.5 }], color: "pink" })).status).toBe(422);
    expect((await bad({ page: 1, rects: [rect], color: "purple" })).status).toBe(422);
    expect((await bad({ page: 0, rects: [rect], color: "pink" })).status).toBe(422);
    expect((await bad({ page: 99, rects: [rect], color: "pink" })).message).toContain(
      "only has 4 pages",
    );
  });

  it("returns 404 for an unknown highlight", async () => {
    const error = await failure(
      unwrap(api.DELETE("/highlights/{id}", doc("00000000-0000-4000-8000-0000000000ff"))),
    );
    expect(error).toMatchObject({ status: 404, code: "highlight_not_found" });
  });
});

describe("bookmarks", () => {
  it("adds, lists and removes a bookmark", async () => {
    const created = await unwrap(
      api.POST("/documents/{id}/bookmarks", {
        ...doc(DOC),
        body: { page: 4, label: "Organelles" },
      }),
    );
    const page = await unwrap(api.GET("/documents/{id}/bookmarks", doc(DOC)));
    expect(page.items.map((b) => b.page)).toEqual([2, 4]);
    await unwrap(api.DELETE("/bookmarks/{id}", doc(created.id)));
    const after = await unwrap(api.GET("/documents/{id}/bookmarks", doc(DOC)));
    expect(after.items.map((b) => b.page)).toEqual([2]);
  });

  it("allows one bookmark per page", async () => {
    const error = await failure(
      unwrap(api.POST("/documents/{id}/bookmarks", { ...doc(DOC), body: { page: 2 } })),
    );
    expect(error).toMatchObject({ status: 409, code: "bookmark_exists" });
  });
});

describe("notes", () => {
  it("lists library and document notes, or only one document's", async () => {
    const all = await unwrap(api.GET("/notes"));
    expect(all.items).toHaveLength(2);
    const mine = await unwrap(api.GET("/notes", { params: { query: { document_id: DOC } } }));
    expect(mine.items.map((n) => n.document_id)).toEqual([DOC]);
  });

  it("creates a library note and a document note, edits and deletes them", async () => {
    const library = await unwrap(api.POST("/notes", { body: { content: "Buy index cards" } }));
    expect(library).toMatchObject({ document_id: null, title: null });
    const forDoc = await unwrap(
      api.POST("/notes", { body: { content: "Re-read", document_id: DOC, title: "To do" } }),
    );
    expect(forDoc.document_id).toBe(DOC);

    const edited = await unwrap(
      api.PATCH("/notes/{id}", {
        ...doc(library.id),
        body: { content: "Buy cards", title: "Shopping" },
      }),
    );
    expect(edited).toMatchObject({ content: "Buy cards", title: "Shopping" });
    const untitled = await unwrap(
      api.PATCH("/notes/{id}", { ...doc(library.id), body: { title: null } }),
    );
    expect(untitled.title).toBeNull();

    await unwrap(api.DELETE("/notes/{id}", doc(library.id)));
    const error = await failure(unwrap(api.DELETE("/notes/{id}", doc(library.id))));
    expect(error.code).toBe("note_not_found");
  });

  it("rejects empty content and a note for a missing document", async () => {
    expect((await failure(unwrap(api.POST("/notes", { body: { content: "  " } })))).status).toBe(
      422,
    );
    const missing = await failure(
      unwrap(
        api.POST("/notes", {
          body: { content: "x", document_id: "00000000-0000-4000-8000-0000000000ff" },
        }),
      ),
    );
    expect(missing.code).toBe("document_not_found");
  });
});

describe("reading state", () => {
  it("returns the saved position of a document", async () => {
    const state = await unwrap(api.GET("/documents/{id}/reading-state", doc(DOC)));
    expect(state).toMatchObject({ last_page: 2, zoom: 1, zoom_mode: "custom" });
  });

  it("returns defaults for a document that was never opened", async () => {
    const state = await unwrap(
      api.GET("/documents/{id}/reading-state", doc(SEED.documents.worldHistory)),
    );
    expect(state).toEqual({ last_page: 1, zoom: 1, zoom_mode: "fit_width", updated_at: null });
  });

  it("saves and rejects positions", async () => {
    const saved = await unwrap(
      api.PUT("/documents/{id}/reading-state", {
        ...doc(DOC),
        body: { last_page: 3, zoom: 1.5, zoom_mode: "custom" },
      }),
    );
    expect(saved).toMatchObject({ last_page: 3, zoom: 1.5 });
    const again = await unwrap(api.GET("/documents/{id}/reading-state", doc(DOC)));
    expect(again.last_page).toBe(3);

    const put = (body: object) =>
      failure(
        unwrap(api.PUT("/documents/{id}/reading-state", { ...doc(DOC), body: body as never })),
      );
    expect((await put({ last_page: 3, zoom: 9, zoom_mode: "custom" })).status).toBe(422);
    expect((await put({ last_page: 3, zoom: 1, zoom_mode: "huge" })).status).toBe(422);
    expect((await put({ last_page: 40, zoom: 1, zoom_mode: "custom" })).status).toBe(422);
  });
});
