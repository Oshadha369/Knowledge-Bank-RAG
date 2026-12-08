import type { components } from "@knowledge-bank/api-types";
import { HttpResponse } from "msw";
import { findDocument, now } from "../db/helpers";
import { commit, getDb } from "../db/store";
import type { Body } from "../http";
import { integer, noContent, oneOf, paginate, param, readBody, route, text, uuid } from "../http";
import { problems } from "../http-problem";

type Schemas = components["schemas"];

const COLORS = [
  "yellow",
  "green",
  "blue",
  "pink",
  "orange",
] as const satisfies readonly Schemas["HighlightColor"][];
const ZOOM_MODES = ["fit_width", "custom"] as const satisfies readonly Schemas["ZoomMode"][];

function checkPage(page: number, pageCount: number | null): void {
  if (pageCount !== null && page > pageCount) {
    throw problems.validation(`This document only has ${pageCount} pages.`, { field: "page" });
  }
}

function readRects(body: Body): Schemas["Rect"][] {
  const value = body.rects;
  const bad = () =>
    problems.validation("Each highlight needs at least one rectangle, with values from 0 to 1.", {
      field: "rects",
    });
  if (!Array.isArray(value) || value.length === 0) throw bad();
  return value.map((item: unknown) => {
    if (typeof item !== "object" || item === null) throw bad();
    const rect = item as Record<string, unknown>;
    const numbers = (["x", "y", "w", "h"] as const).map((key) => rect[key]);
    if (!numbers.every((n) => typeof n === "number" && n >= 0 && n <= 1)) throw bad();
    const [x, y, w, h] = numbers as [number, number, number, number];
    return { x, y, w, h };
  });
}

function nullableText(body: Body, field: string, max: number): string | null | undefined {
  if (body[field] === null) return null;
  return text(body, field, { min: 1, max, required: false });
}

export const annotationHandlers = [
  // ---- Highlights ----
  route.get("/documents/:id/highlights", async (info) => {
    const db = await getDb();
    const doc = findDocument(db, param(info, "id"));
    const rows = db.highlights
      .filter((item) => item.document_id === doc.id)
      .sort((a, b) => a.page - b.page || a.created_at.localeCompare(b.created_at));
    return HttpResponse.json(paginate(rows, new URL(info.request.url)));
  }),

  route.post("/documents/:id/highlights", async (info) => {
    const body = await readBody(info.request);
    const db = await getDb();
    const doc = findDocument(db, param(info, "id"));
    const page = integer(body, "page", { min: 1 });
    checkPage(page, doc.page_count);
    const timestamp = now();
    const highlight: Schemas["Highlight"] = {
      id: crypto.randomUUID(),
      document_id: doc.id,
      page,
      rects: readRects(body),
      color: oneOf(body, "color", COLORS, true),
      text_excerpt: text(body, "text_excerpt", { min: 1, max: 5000, required: false }) ?? null,
      note: text(body, "note", { min: 1, max: 5000, required: false }) ?? null,
      created_at: timestamp,
      updated_at: timestamp,
    };
    db.highlights.push(highlight);
    await commit();
    return HttpResponse.json(highlight, { status: 201 });
  }),

  route.patch("/highlights/:id", async (info) => {
    const body = await readBody(info.request);
    const db = await getDb();
    const highlight = db.highlights.find((item) => item.id === param(info, "id"));
    if (!highlight) throw problems.notFound("highlight_not_found", "highlight");
    const color = oneOf(body, "color", COLORS);
    const note = nullableText(body, "note", 5000);
    if (color === undefined && note === undefined)
      throw problems.validation("Send at least one thing to change.");
    if (color) highlight.color = color;
    if (note !== undefined) highlight.note = note;
    highlight.updated_at = now();
    await commit();
    return HttpResponse.json(highlight);
  }),

  route.delete("/highlights/:id", async (info) => {
    const db = await getDb();
    const id = param(info, "id");
    if (!db.highlights.some((item) => item.id === id))
      throw problems.notFound("highlight_not_found", "highlight");
    db.highlights = db.highlights.filter((item) => item.id !== id);
    await commit();
    return noContent();
  }),

  // ---- Bookmarks ----
  route.get("/documents/:id/bookmarks", async (info) => {
    const db = await getDb();
    const doc = findDocument(db, param(info, "id"));
    const rows = db.bookmarks
      .filter((item) => item.document_id === doc.id)
      .sort((a, b) => a.page - b.page);
    return HttpResponse.json(paginate(rows, new URL(info.request.url)));
  }),

  route.post("/documents/:id/bookmarks", async (info) => {
    const body = await readBody(info.request);
    const db = await getDb();
    const doc = findDocument(db, param(info, "id"));
    const page = integer(body, "page", { min: 1 });
    checkPage(page, doc.page_count);
    if (db.bookmarks.some((item) => item.document_id === doc.id && item.page === page)) {
      throw problems.conflict("bookmark_exists", "This page is already bookmarked.");
    }
    const bookmark: Schemas["Bookmark"] = {
      id: crypto.randomUUID(),
      document_id: doc.id,
      page,
      label: text(body, "label", { min: 1, max: 120, required: false }) ?? null,
      created_at: now(),
    };
    db.bookmarks.push(bookmark);
    await commit();
    return HttpResponse.json(bookmark, { status: 201 });
  }),

  route.delete("/bookmarks/:id", async (info) => {
    const db = await getDb();
    const id = param(info, "id");
    if (!db.bookmarks.some((item) => item.id === id))
      throw problems.notFound("bookmark_not_found", "bookmark");
    db.bookmarks = db.bookmarks.filter((item) => item.id !== id);
    await commit();
    return noContent();
  }),

  // ---- Notes ----
  route.get("/notes", async ({ request }) => {
    const db = await getDb();
    const url = new URL(request.url);
    const documentId = url.searchParams.get("document_id");
    const rows = db.notes
      .filter((note) => !documentId || note.document_id === documentId)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return HttpResponse.json(paginate(rows, url));
  }),

  route.post("/notes", async ({ request }) => {
    const body = await readBody(request);
    const db = await getDb();
    const documentId = uuid(body, "document_id", false);
    if (documentId) findDocument(db, documentId);
    const timestamp = now();
    const note: Schemas["Note"] = {
      id: crypto.randomUUID(),
      document_id: documentId ?? null,
      title: text(body, "title", { min: 1, max: 120, required: false }) ?? null,
      content: text(body, "content", { max: 20000 }),
      created_at: timestamp,
      updated_at: timestamp,
    };
    db.notes.push(note);
    await commit();
    return HttpResponse.json(note, { status: 201 });
  }),

  route.patch("/notes/:id", async (info) => {
    const body = await readBody(info.request);
    const db = await getDb();
    const note = db.notes.find((item) => item.id === param(info, "id"));
    if (!note) throw problems.notFound("note_not_found", "note");
    const title = nullableText(body, "title", 120);
    const content = text(body, "content", { max: 20000, required: false });
    if (title === undefined && content === undefined)
      throw problems.validation("Send at least one thing to change.");
    if (title !== undefined) note.title = title;
    if (content !== undefined) note.content = content;
    note.updated_at = now();
    await commit();
    return HttpResponse.json(note);
  }),

  route.delete("/notes/:id", async (info) => {
    const db = await getDb();
    const id = param(info, "id");
    if (!db.notes.some((item) => item.id === id)) throw problems.notFound("note_not_found", "note");
    db.notes = db.notes.filter((item) => item.id !== id);
    await commit();
    return noContent();
  }),

  // ---- Reading state ----
  route.get("/documents/:id/reading-state", async (info) => {
    const db = await getDb();
    const doc = findDocument(db, param(info, "id"));
    const state: Schemas["ReadingState"] = db.readingStates[doc.id] ?? {
      last_page: 1,
      zoom: 1,
      zoom_mode: "fit_width",
      updated_at: null,
    };
    return HttpResponse.json(state);
  }),

  route.put("/documents/:id/reading-state", async (info) => {
    const body = await readBody(info.request);
    const db = await getDb();
    const doc = findDocument(db, param(info, "id"));
    const lastPage = integer(body, "last_page", { min: 1 });
    checkPage(lastPage, doc.page_count);
    const zoom = body.zoom;
    if (typeof zoom !== "number" || zoom < 0.25 || zoom > 5) {
      throw problems.validation('"zoom" must be a number from 0.25 to 5.', { field: "zoom" });
    }
    const state: Schemas["ReadingState"] = {
      last_page: lastPage,
      zoom,
      zoom_mode: oneOf(body, "zoom_mode", ZOOM_MODES, true),
      updated_at: now(),
    };
    db.readingStates[doc.id] = state;
    await commit();
    return HttpResponse.json(state);
  }),
];
