import { describe, expect, it } from "vitest";
import type { Shelf } from "@/lib/api/types";
import { applyShelfUpdate, booksLabel, sortShelves } from "./shelf-list";

function shelf(name: string, position: number): Shelf {
  return {
    id: name,
    name,
    color: "teal",
    icon: "book",
    position,
    document_count: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
}
const shelves = [shelf("A", 0), shelf("B", 1), shelf("C", 2)];
const names = (list: Shelf[]) => list.map((s) => s.name);

describe("applyShelfUpdate", () => {
  it("moves a shelf down and renumbers", () => {
    const result = applyShelfUpdate(shelves, "A", { position: 1 });
    expect(names(result)).toEqual(["B", "A", "C"]);
    expect(result.map((s) => s.position)).toEqual([0, 1, 2]);
  });

  it("moves a shelf up", () => {
    expect(names(applyShelfUpdate(shelves, "C", { position: 0 }))).toEqual(["C", "A", "B"]);
  });

  it("keeps a position past the end at the end", () => {
    expect(names(applyShelfUpdate(shelves, "A", { position: 99 }))).toEqual(["B", "C", "A"]);
  });

  it("changes name, color and icon without moving", () => {
    const result = applyShelfUpdate(shelves, "B", { name: "Bee", color: "red", icon: "heart" });
    expect(names(result)).toEqual(["A", "Bee", "C"]);
    expect(result[1]).toMatchObject({ color: "red", icon: "heart" });
  });

  it("ignores an unknown shelf and does not change the input", () => {
    expect(names(applyShelfUpdate(shelves, "Z", { position: 0 }))).toEqual(["A", "B", "C"]);
    expect(shelves.map((s) => s.position)).toEqual([0, 1, 2]);
  });
});

describe("helpers", () => {
  it("sorts by position", () => {
    expect(names(sortShelves([shelf("B", 1), shelf("A", 0)]))).toEqual(["A", "B"]);
  });
  it("says 1 book and N books", () => {
    expect(booksLabel(1)).toBe("1 book");
    expect(booksLabel(0)).toBe("0 books");
    expect(booksLabel(5)).toBe("5 books");
  });
});
