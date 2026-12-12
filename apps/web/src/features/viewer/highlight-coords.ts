/**
 * Highlight coordinates (risk R06). A highlight is stored as fractions of its page, so it is right at
 * every zoom. These functions turn what the browser reports for a selection into that stored form and
 * back. The highlight tools themselves arrive in FE-9.
 */

/** A rectangle in screen pixels, as `getBoundingClientRect` or `Range.getClientRects` report it. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A rectangle as fractions of the page: 0 is the left or top edge, 1 the right or bottom edge. */
export interface PageRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const DIGITS = 10_000;
const round = (value: number) => Math.round(value * DIGITS) / DIGITS;

/** Two boxes sit on one line when they overlap vertically by more than half of the shorter one. */
function sameLine(a: PageRect, b: PageRect): boolean {
  const overlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return overlap > Math.min(a.h, b.h) / 2;
}

function merge(a: PageRect, b: PageRect): PageRect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/**
 * Converts the rectangles of a selection on one page to page fractions. Parts outside the page and
 * empty rectangles are dropped, and rectangles that touch on one line become one.
 */
export function toPageRects(selection: readonly Box[], page: Box): PageRect[] {
  if (page.width <= 0 || page.height <= 0) return [];
  const rects: PageRect[] = [];
  for (const box of selection) {
    const left = Math.max(box.left, page.left);
    const top = Math.max(box.top, page.top);
    const right = Math.min(box.left + box.width, page.left + page.width);
    const bottom = Math.min(box.top + box.height, page.top + page.height);
    if (right - left <= 0.5 || bottom - top <= 0.5) continue;
    rects.push({
      x: (left - page.left) / page.width,
      y: (top - page.top) / page.height,
      w: (right - left) / page.width,
      h: (bottom - top) / page.height,
    });
  }
  // Gather the pieces of each line, top to bottom, then join pieces that touch from left to right.
  rects.sort((a, b) => a.y - b.y);
  const rows: PageRect[][] = [];
  for (const rect of rects) {
    const row = rows.find((candidate) => {
      const first = candidate[0];
      return first !== undefined && sameLine(first, rect);
    });
    if (row) row.push(rect);
    else rows.push([rect]);
  }
  const lines: PageRect[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let current = row[0];
    for (const rect of row.slice(1)) {
      // A gap up to one line height is a space between words. Heights are page-height fractions, so
      // convert the gap to page-width fractions.
      const gap = (current?.h ?? 0) * (page.height / page.width);
      if (current && rect.x <= current.x + current.w + gap) {
        current = merge(current, rect);
      } else {
        if (current) lines.push(current);
        current = rect;
      }
    }
    if (current) lines.push(current);
  }
  lines.sort((a, b) => a.y - b.y || a.x - b.x);
  return lines.map((rect) => ({
    x: round(rect.x),
    y: round(rect.y),
    w: round(rect.w),
    h: round(rect.h),
  }));
}

/** Where to draw stored rectangles on a page that is `width` by `height` pixels now. */
export function toPixels(rects: readonly PageRect[], width: number, height: number): Box[] {
  return rects.map((rect) => ({
    left: rect.x * width,
    top: rect.y * height,
    width: rect.w * width,
    height: rect.h * height,
  }));
}
