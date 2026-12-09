import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Vitest runs from apps/web.
const css = readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`No ${selector} block in globals.css`);
  const body = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((m) => [m[1], m[2]]),
  );
}

const DIRECTIONS = {
  A: { ...block(":root") },
} as const;

function channel(value: number): number {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

/** WCAG 2.1 contrast ratio between two colors, from 1 to 21. */
function ratio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const SHELF = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];
const HIGHLIGHT = ["yellow", "green", "blue", "pink", "orange"];

describe("contrast calculation", () => {
  it("matches known WCAG values", () => {
    expect(ratio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(ratio("#777777", "#ffffff")).toBeCloseTo(4.48, 1);
    expect(ratio("#ffffff", "#ffffff")).toBe(1);
  });
});

for (const [name, v] of Object.entries(DIRECTIONS)) {
  describe(`brand ${name}`, () => {
    const get = (key: string): string => {
      const value = v[key];
      if (!value) throw new Error(`--${key} is not defined for ${name}`);
      return value;
    };
    const text = (fg: string, bg: string, min = 4.5) =>
      expect(ratio(get(fg), get(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(min);

    it("keeps body text strongly readable (7:1)", () => {
      text("foreground", "background", 7);
      text("foreground", "muted", 7);
      text("card-foreground", "card", 7);
      text("popover-foreground", "popover", 7);
    });

    it("keeps secondary text readable (4.5:1)", () => {
      text("muted-foreground", "background");
      text("muted-foreground", "muted");
      text("secondary-foreground", "secondary");
      text("accent-foreground", "accent");
    });

    it("makes button labels and primary-colored text readable", () => {
      text("primary-foreground", "primary");
      text("primary", "background");
      text("primary", "muted");
      text("destructive-foreground", "destructive");
      text("destructive", "background");
      text("destructive", "destructive-tint");
    });

    it("makes status text readable on its tint and on white", () => {
      for (const status of ["success", "info", "warning"]) {
        text(status, `${status}-tint`);
        text(status, "background");
      }
    });

    it("makes the edges of controls and the focus ring visible (3:1)", () => {
      text("input", "background", 3);
      text("ring", "background", 3);
      text("primary", "background", 3);
    });

    it("makes shelf colors usable as icons and text backgrounds", () => {
      for (const color of SHELF) {
        text(`shelf-${color}`, "background", 3);
        text(`shelf-${color}`, `shelf-${color}-tint`, 4.5);
        text("foreground", `shelf-${color}-tint`, 7);
      }
    });

    it("keeps text readable under every highlighter color", () => {
      for (const color of HIGHLIGHT) text("foreground", `highlight-${color}`, 7);
    });
  });
}
