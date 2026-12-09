import type { Shelf, ShelfUpdate } from "@/lib/api/types";

/** Sidebar order: by position, which the server keeps as 0, 1, 2 … */
export function sortShelves(shelves: readonly Shelf[]): Shelf[] {
  return [...shelves].sort((a, b) => a.position - b.position);
}

/**
 * What the shelf list will look like after an update. Used to show a move straight away, before the
 * server answers. The server stays the authority: the list is refetched afterwards.
 */
export function applyShelfUpdate(
  shelves: readonly Shelf[],
  id: string,
  update: ShelfUpdate,
): Shelf[] {
  const sorted = sortShelves(shelves);
  const index = sorted.findIndex((shelf) => shelf.id === id);
  const current = sorted[index];
  if (!current) return sorted;

  const changed: Shelf = { ...current };
  if (update.name !== undefined) changed.name = update.name;
  if (update.color !== undefined) changed.color = update.color;
  if (update.icon !== undefined) changed.icon = update.icon;

  const without = sorted.filter((shelf) => shelf.id !== id);
  const target = update.position === undefined ? index : Math.min(update.position, without.length);
  without.splice(target, 0, changed);
  return without.map((shelf, position) => ({ ...shelf, position }));
}

export function booksLabel(count: number): string {
  return count === 1 ? "1 book" : `${count} books`;
}
