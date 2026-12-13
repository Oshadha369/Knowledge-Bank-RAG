/** The space between two pages, in pixels. */
export const PAGE_GAP = 16;

/** A page's size in PDF units, as drawn at 100%. */
export interface PageSize {
  width: number;
  height: number;
}

export interface PageLayout {
  /** Distance from the top of the scroll area to the top of each page. Index 0 is page 1. */
  tops: number[];
  widths: number[];
  heights: number[];
  /** Height of the whole stack of pages, including the space above and below. */
  total: number;
  widest: number;
}

/**
 * Where every page sits at a given scale. Pages are placed by arithmetic rather than measured, so a
 * 300-page book needs no layout work in the browser and a jump to any page lands in the right place.
 * `sizes` holds the pages measured so far; the rest use `fallback`.
 */
export function layoutPages(
  count: number,
  sizes: ReadonlyMap<number, PageSize>,
  fallback: PageSize,
  scale: number,
): PageLayout {
  const tops: number[] = [];
  const widths: number[] = [];
  const heights: number[] = [];
  let y = PAGE_GAP;
  let widest = 0;
  for (let page = 1; page <= count; page++) {
    const size = sizes.get(page) ?? fallback;
    const width = size.width * scale;
    const height = size.height * scale;
    tops.push(y);
    widths.push(width);
    heights.push(height);
    widest = Math.max(widest, width);
    y += height + PAGE_GAP;
  }
  return { tops, widths, heights, total: y, widest };
}

/** The page (counting from 1) that covers the given distance from the top. Before the first page: 1. */
export function pageAtOffset(layout: PageLayout, offset: number): number {
  let low = 0;
  let high = layout.tops.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((layout.tops[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

/** Where `offset` falls inside its page: 0 at the top edge, 1 at the bottom edge. */
export function fractionInPage(layout: PageLayout, offset: number): number {
  const page = pageAtOffset(layout, offset);
  const height = layout.heights[page - 1] ?? 0;
  if (height === 0) return 0;
  const fraction = (offset - (layout.tops[page - 1] ?? 0)) / height;
  return Math.min(1, Math.max(0, fraction));
}

/** The distance from the top for a position inside a page. The reverse of the two functions above. */
export function offsetOf(layout: PageLayout, page: number, fraction = 0): number {
  const index = Math.min(layout.tops.length, Math.max(1, page)) - 1;
  return (layout.tops[index] ?? 0) + (layout.heights[index] ?? 0) * fraction;
}

/**
 * The pages worth drawing: those on screen plus `buffer` pixels either side, so scrolling never
 * shows a blank page. Returns page numbers counting from 1; `last < first` means no pages.
 */
export function visibleRange(
  layout: PageLayout,
  scrollTop: number,
  viewportHeight: number,
  buffer: number,
): { first: number; last: number } {
  if (layout.tops.length === 0) return { first: 1, last: 0 };
  const top = scrollTop - buffer;
  const bottom = scrollTop + viewportHeight + buffer;
  const first = pageAtOffset(layout, top);
  let last = pageAtOffset(layout, bottom);
  // A page that starts below `bottom` is not visible; pageAtOffset gives page 1 above the first page.
  if ((layout.tops[last - 1] ?? 0) > bottom) last -= 1;
  return { first, last: Math.max(first - 1, last) };
}

/**
 * Where to scroll so that a page shows: its top with `margin` above it, or, for a spot `at` further
 * down, that spot a third of the way down the screen. It never goes above the page's top, or the page
 * before would count as the current one.
 */
export function jumpTop(
  layout: PageLayout,
  page: number,
  at: number,
  viewportHeight: number,
  margin: number,
): number {
  const top = offsetOf(layout, page) - margin;
  return Math.max(top, offsetOf(layout, page, at) - viewportHeight / 3);
}
