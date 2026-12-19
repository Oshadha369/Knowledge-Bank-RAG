import type { components } from "@knowledge-bank/api-types";
import { HttpResponse } from "msw";
import { findShelf, now, removeDocuments, toShelf } from "../db/helpers";
import { commit, getDb } from "../db/store";
import type { MockDb } from "../db/types";
import { noContent, oneOf, paginate, param, readBody, route, text } from "../http";
import { problems } from "../http-problem";

type Schemas = components["schemas"];

const COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const satisfies readonly Schemas["ShelfColor"][];
const ICONS = [
  "book",
  "library",
  "graduation-cap",
  "flask-conical",
  "landmark",
  "briefcase",
  "calculator",
  "globe",
  "lightbulb",
  "heart",
  "music",
  "palette",
] as const satisfies readonly Schemas["ShelfIcon"][];

function ensureNameFree(db: MockDb, name: string, exceptId?: string): void {
  const taken = db.shelves.some(
    (shelf) => shelf.id !== exceptId && shelf.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken)
    throw problems.conflict("shelf_name_taken", "You already have a shelf with that name.");
}

function renumber(db: MockDb): void {
  db.shelves.forEach((shelf, index) => {
    shelf.position = index;
  });
}

export const shelfHandlers = [
  route.get("/shelves", async ({ request }) => {
    const db = await getDb();
    const ordered = [...db.shelves].sort((a, b) => a.position - b.position);
    const page = paginate(ordered, new URL(request.url));
    return HttpResponse.json({ ...page, items: page.items.map((shelf) => toShelf(db, shelf)) });
  }),

  route.post("/shelves", async ({ request }) => {
    const body = await readBody(request);
    const name = text(body, "name", { max: 80 });
    const color = oneOf(body, "color", COLORS);
    const icon = oneOf(body, "icon", ICONS);
    const db = await getDb();
    ensureNameFree(db, name);
    const timestamp = now();
    const shelf = {
      id: crypto.randomUUID(),
      name,
      color: color ?? COLORS[db.shelves.length % COLORS.length] ?? "blue",
      icon: icon ?? "book",
      position: db.shelves.length,
      created_at: timestamp,
      updated_at: timestamp,
    };
    db.shelves.push(shelf);
    await commit();
    return HttpResponse.json(toShelf(db, shelf), { status: 201 });
  }),

  route.patch("/shelves/:shelf_id", async (info) => {
    const body = await readBody(info.request);
    const db = await getDb();
    const shelf = findShelf(db, param(info, "shelf_id"));
    const name = text(body, "name", { max: 80, required: false });
    const color = oneOf(body, "color", COLORS);
    const icon = oneOf(body, "icon", ICONS);
    const position = body.position;
    if (name === undefined && !color && !icon && position === undefined) {
      throw problems.validation("Send at least one thing to change.");
    }
    if (
      position !== undefined &&
      (typeof position !== "number" || !Number.isInteger(position) || position < 0)
    ) {
      throw problems.validation('"position" must be a whole number, 0 or more.', {
        field: "position",
      });
    }
    if (name !== undefined) {
      ensureNameFree(db, name, shelf.id);
      shelf.name = name;
    }
    if (color) shelf.color = color;
    if (icon) shelf.icon = icon;
    if (typeof position === "number") {
      db.shelves.sort((a, b) => a.position - b.position);
      db.shelves.splice(db.shelves.indexOf(shelf), 1);
      db.shelves.splice(Math.min(position, db.shelves.length), 0, shelf);
      renumber(db);
    }
    shelf.updated_at = now();
    await commit();
    return HttpResponse.json(toShelf(db, shelf));
  }),

  route.delete("/shelves/:shelf_id", async (info) => {
    const db = await getDb();
    const shelf = findShelf(db, param(info, "shelf_id"));
    await removeDocuments(
      db,
      db.documents.filter((row) => row.shelf_id === shelf.id).map((row) => row.id),
    );
    db.shelves = db.shelves.filter((candidate) => candidate.id !== shelf.id);
    db.shelves.sort((a, b) => a.position - b.position);
    renumber(db);
    await commit();
    return noContent();
  }),
];
