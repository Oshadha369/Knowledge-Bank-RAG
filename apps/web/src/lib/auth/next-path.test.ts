import { describe, expect, it } from "vitest";
import { safeNextPath } from "./next-path";

describe("safeNextPath", () => {
  it("keeps a path inside the app", () => {
    expect(safeNextPath("/shelves/abc?x=1")).toBe("/shelves/abc?x=1");
  });
  it("falls back when there is nothing", () => {
    expect(safeNextPath(null)).toBe("/library");
    expect(safeNextPath("")).toBe("/library");
  });
  it("never leaves the site", () => {
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      String.raw`/\evil.example`,
      "javascript:alert(1)",
    ]) {
      expect(safeNextPath(bad)).toBe("/library");
    }
  });
  it("never leaves the site through characters the browser throws away", () => {
    // A browser drops tabs and line breaks from an address, so "/<tab>/evil.example" means "//evil.example".
    for (const bad of ["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/\t\t//evil"]) {
      expect(safeNextPath(bad)).toBe("/library");
    }
    // The same, as it arrives from a link: /sign-in?next=/%09/evil.example
    const next = new URLSearchParams("next=/%09/evil.example").get("next");
    expect(safeNextPath(next)).toBe("/library");
  });
  it("does not loop back into the sign-in screens", () => {
    expect(safeNextPath("/sign-in?next=/library")).toBe("/library");
    expect(safeNextPath("/sign-up")).toBe("/library");
  });
});
