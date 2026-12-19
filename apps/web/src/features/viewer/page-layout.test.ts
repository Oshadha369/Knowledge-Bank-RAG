import { describe, expect, it } from "vitest";
import {
  fractionInPage,
  jumpTop,
  layoutPages,
  offsetOf,
  pageAtOffset,
  PAGE_GAP,
  visibleRange,
} from "./page-layout";

const LETTER = { width: 612, height: 792 };
const none = new Map();

describe("layoutPages", () => {
  it("stacks pages with a gap and scales them", () => {
    const layout = layoutPages(3, none, LETTER, 0.5);
    expect(layout.heights).toEqual([396, 396, 396]);
    expect(layout.tops).toEqual([PAGE_GAP, 396 + 2 * PAGE_GAP, 2 * 396 + 3 * PAGE_GAP]);
    expect(layout.total).toBe(3 * 396 + 4 * PAGE_GAP);
    expect(layout.widest).toBe(306);
  });

  it("uses a measured size over the fallback", () => {
    const sizes = new Map([[2, { width: 800, height: 400 }]]);
    const layout = layoutPages(3, sizes, LETTER, 1);
    expect(layout.heights).toEqual([792, 400, 792]);
    expect(layout.widest).toBe(800);
  });

  it("handles no pages", () => {
    const layout = layoutPages(0, none, LETTER, 1);
    expect(layout.tops).toEqual([]);
    expect(pageAtOffset(layout, 100)).toBe(1);
    expect(visibleRange(layout, 0, 500, 100).last).toBeLessThan(1);
  });
});

describe("finding a page", () => {
  const layout = layoutPages(300, none, LETTER, 1);

  it("finds the page at an offset, including the edges", () => {
    expect(pageAtOffset(layout, -50)).toBe(1);
    expect(pageAtOffset(layout, 0)).toBe(1);
    expect(pageAtOffset(layout, layout.tops[149] ?? 0)).toBe(150);
    expect(pageAtOffset(layout, (layout.tops[149] ?? 0) - 1)).toBe(149);
    expect(pageAtOffset(layout, layout.total + 1000)).toBe(300);
  });

  it("round-trips a position inside a page", () => {
    const offset = offsetOf(layout, 120, 0.25);
    expect(pageAtOffset(layout, offset)).toBe(120);
    expect(fractionInPage(layout, offset)).toBeCloseTo(0.25, 5);
  });

  it("keeps the same place in the page when the zoom changes", () => {
    const before = layoutPages(300, none, LETTER, 1);
    const after = layoutPages(300, none, LETTER, 2);
    const offset = offsetOf(before, 77, 0.4);
    const moved = offsetOf(after, pageAtOffset(before, offset), fractionInPage(before, offset));
    expect(pageAtOffset(after, moved)).toBe(77);
    expect(fractionInPage(after, moved)).toBeCloseTo(0.4, 5);
  });

  it("clamps pages outside the book", () => {
    expect(offsetOf(layout, 0)).toBe(layout.tops[0]);
    expect(offsetOf(layout, 9999)).toBe(layout.tops[299]);
  });
});

describe("visibleRange", () => {
  const layout = layoutPages(300, none, LETTER, 1);

  it("covers the screen plus a buffer, and a handful of pages out of 300", () => {
    const top = offsetOf(layout, 150);
    const range = visibleRange(layout, top, 900, 900);
    expect(range.first).toBeLessThanOrEqual(149);
    expect(range.last).toBeGreaterThanOrEqual(151);
    expect(range.last - range.first).toBeLessThan(8);
  });

  it("starts at page 1 at the top and ends at the last page at the bottom", () => {
    expect(visibleRange(layout, 0, 900, 900).first).toBe(1);
    expect(visibleRange(layout, layout.total - 900, 900, 900).last).toBe(300);
  });

  it("includes every page when zoomed far out", () => {
    const small = layoutPages(5, none, LETTER, 0.25);
    expect(visibleRange(small, 0, 2000, 500)).toEqual({ first: 1, last: 5 });
  });
});

describe("jumpTop", () => {
  const layout = layoutPages(3, none, LETTER, 1);

  it("stays on the page for a spot near its top", () => {
    const top = jumpTop(layout, 2, 0.1, 600, 8);
    expect(top).toBe(offsetOf(layout, 2) - 8);
    expect(pageAtOffset(layout, top + 24)).toBe(2);
  });

  it("puts a spot further down a third of the way down the screen", () => {
    expect(jumpTop(layout, 2, 0.8, 600, 8)).toBe(offsetOf(layout, 2, 0.8) - 200);
  });
});
