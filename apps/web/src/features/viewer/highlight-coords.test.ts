import { describe, expect, it } from "vitest";
import { type Box, toPageRects, toPixels } from "./highlight-coords";

const page = (scale: number, left = 40, top = 100): Box => ({
  left,
  top,
  width: 612 * scale,
  height: 792 * scale,
});

/** The same line of text, drawn at any zoom: 30% across the page, 34% down, 30% wide. */
const line = (box: Box): Box => ({
  left: box.left + box.width * 0.12,
  top: box.top + box.height * 0.34,
  width: box.width * 0.3,
  height: box.height * 0.02,
});

describe("toPageRects", () => {
  it("gives the same answer at every zoom and wherever the page sits on screen", () => {
    const expected = toPageRects([line(page(1))], page(1));
    expect(expected).toEqual([{ x: 0.12, y: 0.34, w: 0.3, h: 0.02 }]);
    for (const scale of [0.25, 0.5, 0.75, 1.25, 2, 3, 5]) {
      for (const [left, top] of [
        [0, 0],
        [-300, -4000],
      ] as const) {
        const box = page(scale, left, top);
        expect(toPageRects([line(box)], box)).toEqual(expected);
      }
    }
  });

  it("joins the pieces of one line and keeps separate lines apart", () => {
    const box = page(1);
    const piece = (x: number, y: number, w: number): Box => ({
      left: box.left + x * box.width,
      top: box.top + y * box.height,
      width: w * box.width,
      height: 0.02 * box.height,
    });
    const rects = toPageRects(
      [piece(0.5, 0.2, 0.2), piece(0.1, 0.2, 0.2), piece(0.3, 0.2005, 0.2), piece(0.1, 0.25, 0.4)],
      box,
    );
    expect(rects).toHaveLength(2);
    expect(rects[0]).toMatchObject({ x: 0.1, w: 0.6 });
    expect(rects[1]).toMatchObject({ y: 0.25, w: 0.4 });
  });

  it("does not join pieces that are far apart on a line", () => {
    const box = page(1);
    const rects = toPageRects(
      [
        { left: box.left, top: box.top, width: 50, height: 12 },
        { left: box.left + 400, top: box.top, width: 50, height: 12 },
      ],
      box,
    );
    expect(rects).toHaveLength(2);
  });

  it("clips to the page and drops empty or outside pieces", () => {
    const box = page(1);
    const rects = toPageRects(
      [
        { left: box.left - 50, top: box.top + 10, width: 100, height: 10 },
        { left: box.left + 10, top: box.top + 30, width: 0, height: 10 },
        { left: box.left + 10, top: box.top + box.height + 5, width: 100, height: 10 },
      ],
      box,
    );
    expect(rects).toHaveLength(1);
    expect(rects[0]?.x).toBe(0);
    expect(rects[0]?.w).toBeCloseTo(50 / 612, 3);
  });

  it("returns nothing for a page with no size", () => {
    expect(toPageRects([{ left: 0, top: 0, width: 10, height: 10 }], page(0))).toEqual([]);
  });
});

describe("toPixels", () => {
  it("draws stored rectangles on a page of any size", () => {
    const stored = [{ x: 0.12, y: 0.34, w: 0.3, h: 0.02 }];
    const [small] = toPixels(stored, 306, 396);
    const [large] = toPixels(stored, 1224, 1584);
    expect(small).toMatchObject({ left: 36.72, width: 91.8 });
    expect(large?.left).toBeCloseTo((small?.left ?? 0) * 4, 5);
    expect(large?.height).toBeCloseTo((small?.height ?? 0) * 4, 5);
  });

  it("is the reverse of toPageRects", () => {
    const box = page(2);
    const rects = toPageRects([line(box)], box);
    const [back] = toPixels(rects, box.width, box.height);
    expect(back?.left).toBeCloseTo(line(box).left - box.left, 1);
    expect(back?.top).toBeCloseTo(line(box).top - box.top, 1);
  });
});
