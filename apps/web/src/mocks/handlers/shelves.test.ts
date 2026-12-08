import { describe, expect, it } from "vitest";
import { ApiError, unwrap } from "@/lib/api/client";
import { SEED } from "../db/seed";
import { setupMockApi } from "../test-utils";

const api = setupMockApi();

async function expectError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status, code });
}

describe("shelves", () => {
  it("lists the seeded shelves in order, with document counts", async () => {
    const page = await unwrap(api.GET("/shelves"));
    expect(page.items.map((s) => s.name)).toEqual([
      "Biology",
      "Economics",
      "History",
      "Study Skills",
    ]);
    expect(page.items.map((s) => s.document_count)).toEqual([2, 2, 2, 1]);
    expect(page.next_cursor).toBeNull();
  });

  it("creates a shelf with defaults and puts it last", async () => {
    const shelf = await unwrap(api.POST("/shelves", { body: { name: "  Chemistry  " } }));
    expect(shelf).toMatchObject({
      name: "Chemistry",
      icon: "book",
      position: 4,
      document_count: 0,
    });
    expect(shelf.color).toBeTruthy();
  });

  it("rejects a duplicate name, ignoring case", async () => {
    await expectError(
      unwrap(api.POST("/shelves", { body: { name: "biology" } })),
      409,
      "shelf_name_taken",
    );
  });

  it("rejects an empty or too long name", async () => {
    await expectError(
      unwrap(api.POST("/shelves", { body: { name: "   " } })),
      422,
      "validation_error",
    );
    await expectError(
      unwrap(api.POST("/shelves", { body: { name: "x".repeat(81) } })),
      422,
      "validation_error",
    );
  });

  it("renames, recolors and changes the icon", async () => {
    const shelf = await unwrap(
      api.PATCH("/shelves/{shelf_id}", {
        params: { path: { shelf_id: SEED.shelves.biology } },
        body: { name: "Life Science", color: "teal", icon: "lightbulb" },
      }),
    );
    expect(shelf).toMatchObject({ name: "Life Science", color: "teal", icon: "lightbulb" });
  });

  it("lets a shelf keep its own name when renamed", async () => {
    const shelf = await unwrap(
      api.PATCH("/shelves/{shelf_id}", {
        params: { path: { shelf_id: SEED.shelves.biology } },
        body: { name: "BIOLOGY" },
      }),
    );
    expect(shelf.name).toBe("BIOLOGY");
  });

  it("refuses a rename to another shelf's name", async () => {
    await expectError(
      unwrap(
        api.PATCH("/shelves/{shelf_id}", {
          params: { path: { shelf_id: SEED.shelves.biology } },
          body: { name: "Economics" },
        }),
      ),
      409,
      "shelf_name_taken",
    );
  });

  it("reorders shelves and keeps positions 0..n-1", async () => {
    await unwrap(
      api.PATCH("/shelves/{shelf_id}", {
        params: { path: { shelf_id: SEED.shelves.study } },
        body: { position: 0 },
      }),
    );
    const page = await unwrap(api.GET("/shelves"));
    expect(page.items.map((s) => s.name)).toEqual([
      "Study Skills",
      "Biology",
      "Economics",
      "History",
    ]);
    expect(page.items.map((s) => s.position)).toEqual([0, 1, 2, 3]);
  });

  it("deletes a shelf together with its documents", async () => {
    await unwrap(
      api.DELETE("/shelves/{shelf_id}", { params: { path: { shelf_id: SEED.shelves.biology } } }),
    );
    const shelves = await unwrap(api.GET("/shelves"));
    expect(shelves.items.map((s) => s.position)).toEqual([0, 1, 2]);
    const documents = await unwrap(api.GET("/search"));
    expect(documents.items.map((d) => d.name)).not.toContain("Cell Biology Notes");
    await expectError(
      unwrap(api.GET("/documents/{id}", { params: { path: { id: SEED.documents.cellBiology } } })),
      404,
      "document_not_found",
    );
  });

  it("reports an unknown shelf as 404 with the standard error body", async () => {
    const result = await api.PATCH("/shelves/{shelf_id}", {
      params: { path: { shelf_id: "00000000-0000-4000-8000-0000000000ff" } },
      body: { name: "x" },
    });
    expect(result.response.status).toBe(404);
    expect(result.error?.error).toMatchObject({ code: "shelf_not_found" });
    expect(result.error?.error.request_id).toMatch(/^req_/);
  });

  it("pages through a list with a cursor", async () => {
    const first = await unwrap(api.GET("/shelves", { params: { query: { limit: 3 } } }));
    expect(first.items).toHaveLength(3);
    expect(first.next_cursor).not.toBeNull();
    const second = await unwrap(
      api.GET("/shelves", { params: { query: { limit: 3, cursor: first.next_cursor ?? "" } } }),
    );
    expect(second.items.map((s) => s.name)).toEqual(["Study Skills"]);
    expect(second.next_cursor).toBeNull();
  });

  it("rejects a bad limit or cursor", async () => {
    await expectError(
      unwrap(api.GET("/shelves", { params: { query: { limit: 0 } } })),
      422,
      "validation_error",
    );
    await expectError(
      unwrap(api.GET("/shelves", { params: { query: { cursor: "%%%" } } })),
      422,
      "validation_error",
    );
  });
});
