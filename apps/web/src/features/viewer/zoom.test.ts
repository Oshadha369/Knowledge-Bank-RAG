import { describe, expect, it } from "vitest";
import {
  clampZoom,
  FIT_MARGIN,
  fitWidthScale,
  formatZoom,
  MAX_ZOOM,
  MIN_ZOOM,
  parsePageParam,
  stepZoom,
} from "./zoom";

describe("zoom", () => {
  it("steps up and down through the usual sizes", () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(0.5, -1)).toBe(MIN_ZOOM);
    expect(stepZoom(5, 1)).toBe(MAX_ZOOM);
  });

  it("moves on from an in-between zoom, such as a fitted one", () => {
    expect(stepZoom(1.1, 1)).toBe(1.25);
    expect(stepZoom(1.1, -1)).toBe(1);
    expect(stepZoom(1.2501, 1)).toBe(1.5);
  });

  it("clamps to the range the server accepts", () => {
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(40)).toBe(MAX_ZOOM);
  });

  it("fits a page to the room, leaving a margin", () => {
    expect(fitWidthScale(612 + 2 * FIT_MARGIN, 612)).toBeCloseTo(1, 5);
    expect(fitWidthScale(300, 612)).toBeLessThan(0.5);
    expect(fitWidthScale(300, 0)).toBe(1);
    expect(fitWidthScale(10, 612)).toBe(MIN_ZOOM);
  });

  it("writes a percentage", () => {
    expect(formatZoom(1)).toBe("100%");
    expect(formatZoom(1.2345)).toBe("123%");
  });
});

describe("parsePageParam", () => {
  it("accepts whole pages and caps at the last page", () => {
    expect(parsePageParam("12", 300)).toBe(12);
    expect(parsePageParam("999", 300)).toBe(300);
    expect(parsePageParam(" 3 ", 10)).toBe(3);
  });

  it("ignores anything else", () => {
    for (const bad of [null, "", "0", "-2", "1.5", "abc", "1e3", "12abc"]) {
      expect(parsePageParam(bad, 300)).toBeNull();
    }
  });
});
