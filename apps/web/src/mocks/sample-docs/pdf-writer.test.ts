import { describe, expect, it } from "vitest";
import { PASSAGES, SAMPLE_DOCS } from "./content";
import { buildPdf, layoutDocument, lineRect } from "./pdf-writer";

const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

describe("buildPdf", () => {
  it("writes a cross-reference table whose offsets point at the objects", () => {
    for (const doc of Object.values(SAMPLE_DOCS)) {
      const text = latin1(buildPdf(doc));
      const start = Number(/startxref\n(\d+)\n/.exec(text)?.[1]);
      expect(text.slice(start, start + 4)).toBe("xref");
      const entries = [...text.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)];
      expect(entries.length).toBeGreaterThan(5);
      entries.forEach((entry, index) => {
        const at = Number(entry[1]);
        expect(text.slice(at, at + `${index + 1} 0 obj`.length)).toBe(`${index + 1} 0 obj`);
      });
    }
  });

  it("is deterministic", () => {
    const doc = SAMPLE_DOCS["cell-biology"];
    expect(latin1(buildPdf(doc))).toBe(latin1(buildPdf(doc)));
  });

  it("has one page per sample page, with the heading as text", () => {
    for (const doc of Object.values(SAMPLE_DOCS)) {
      const text = latin1(buildPdf(doc));
      expect(text.match(/\/Type \/Page /g)).toHaveLength(doc.pages.length);
      for (const page of doc.pages) expect(text).toContain(`(${page.heading})`);
    }
  });

  it("keeps every line inside the page margins", () => {
    for (const doc of Object.values(SAMPLE_DOCS)) {
      for (const lines of layoutDocument(doc)) {
        for (const line of lines) {
          const rect = lineRect(line);
          expect(rect.x + rect.w).toBeLessThanOrEqual(1);
          expect(rect.y).toBeGreaterThanOrEqual(0);
          expect(rect.y + rect.h).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});

describe("sample passages", () => {
  it("quote text that really is on the cited page", () => {
    for (const passage of PASSAGES) {
      const page = SAMPLE_DOCS[passage.doc].pages[passage.page - 1];
      expect(page, `${passage.doc} page ${passage.page}`).toBeDefined();
      expect(page?.paragraphs.join(" ")).toContain(passage.quote);
    }
  });
});
