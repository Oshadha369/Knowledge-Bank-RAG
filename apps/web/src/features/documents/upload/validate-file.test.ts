import { describe, expect, it } from "vitest";
import { checkFile } from "./validate-file";

const MB = 1024 * 1024;
const limits = { maxFileBytes: 50 * MB, remainingBytes: 200 * MB };
const check = (name: string, size: number, over = {}) =>
  checkFile({ name, size }, { ...limits, ...over });

describe("checkFile", () => {
  it.each([
    ["book.pdf", "application/pdf"],
    ["Notes.DOCX", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["sheet.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["slides.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
    ["readme.txt", "text/plain"],
    ["notes.md", "text/markdown"],
    ["a.b.c.pdf", "application/pdf"],
  ])("accepts %s", (name, mimeType) => {
    expect(check(name, MB)).toEqual({ ok: true, mimeType });
  });

  it("refuses other kinds of file and names the kinds that work", () => {
    for (const name of ["photo.png", "archive.zip", "noextension", "old.doc", "script.js"]) {
      const result = check(name, MB);
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.message).toMatch(/PDF, Word, Excel, PowerPoint, text or Markdown/);
    }
  });

  it("refuses an empty file", () => {
    const result = check("empty.pdf", 0);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.message).toMatch(/empty/);
  });

  it("allows a file exactly at the limit and refuses one byte over, saying the limit", () => {
    expect(check("big.pdf", 50 * MB).ok).toBe(true);
    const result = check("big.pdf", 50 * MB + 1);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/up to 50 MB/);
  });

  it("refuses a file that does not fit in the storage left", () => {
    expect(check("a.pdf", 10 * MB, { remainingBytes: 10 * MB }).ok).toBe(true);
    const result = check("a.pdf", 10 * MB + 1, { remainingBytes: 10 * MB });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/enough storage/);
  });

  it("never shows technical words", () => {
    const result = check("x.png", MB);
    if (!result.ok) expect(result.message).not.toMatch(/mime|extension|422|bytes/i);
  });
});
