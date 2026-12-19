import type { SampleDoc } from "./content";

/** Letter size, in PDF points. */
export const PAGE_WIDTH = 612;
export const PAGE_HEIGHT = 792;
export const MARGIN_X = 72;

const TOP = 90;
const BODY_SIZE = 11;
const LEADING = 16;
const PARAGRAPH_GAP = 10;
const MAX_CHARS = 78;
/** Average glyph width as a fraction of the font size, used to estimate where a line ends. */
const AVERAGE_GLYPH = 0.5;

export interface Line {
  text: string;
  font: "F1" | "F2";
  size: number;
  /** Distance of the text baseline from the top edge of the page. */
  baseline: number;
}

function wrap(text: string): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(" ")) {
    if (current && current.length + 1 + word.length > MAX_CHARS) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Decides where every line of every page goes. The PDF and the seed highlights both use it. */
export function layoutDocument(doc: SampleDoc): Line[][] {
  return doc.pages.map((page, pageIndex) => {
    const lines: Line[] = [];
    let y = TOP;
    if (pageIndex === 0) {
      lines.push({ text: doc.title, font: "F2", size: 22, baseline: y });
      y += 40;
    }
    lines.push({ text: page.heading, font: "F2", size: 16, baseline: y });
    y += 34;
    for (const paragraph of page.paragraphs) {
      for (const text of wrap(paragraph)) {
        lines.push({ text, font: "F1", size: BODY_SIZE, baseline: y });
        y += LEADING;
      }
      y += PARAGRAPH_GAP;
    }
    lines.push({
      text: `Page ${pageIndex + 1} of ${doc.pages.length}`,
      font: "F1",
      size: 9,
      baseline: PAGE_HEIGHT - 48,
    });
    return lines;
  });
}

/** A rectangle covering a line, as fractions of the page size (the highlight format). */
export function lineRect(line: Line): { x: number; y: number; w: number; h: number } {
  const width = Math.min(line.text.length * line.size * AVERAGE_GLYPH, PAGE_WIDTH - 2 * MARGIN_X);
  return {
    x: round(MARGIN_X / PAGE_WIDTH),
    y: round((line.baseline - line.size * 0.9) / PAGE_HEIGHT),
    w: round(width / PAGE_WIDTH),
    h: round((line.size * 1.2) / PAGE_HEIGHT),
  };
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function escapePdf(text: string): string {
  return text.replace(/[\\()]/g, (char) => `\\${char}`);
}

function pageContent(lines: Line[]): string {
  const parts = lines.map(
    (line) =>
      `BT /${line.font} ${line.size} Tf ${MARGIN_X} ${round(PAGE_HEIGHT - line.baseline)} Td (${escapePdf(line.text)}) Tj ET`,
  );
  return parts.join("\n");
}

/** Builds a small, uncompressed PDF whose text can be selected. The same input gives the same bytes. */
export function buildPdf(doc: SampleDoc): Uint8Array {
  const layout = layoutDocument(doc);
  const pageIds = layout.map((_, index) => 6 + index * 2);
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${layout.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Title (${escapePdf(doc.title)}) /Producer (Knowledge Bank mock data) >>`,
  ];
  layout.forEach((lines, index) => {
    const content = pageContent(lines);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Rotate ${doc.pages[index]?.rotate ?? 0} /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + index * 2 + 1} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  });

  let output = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(output.length);
    output += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = output.length;
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) output += `${String(offset).padStart(10, "0")} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  const bytes = new Uint8Array(output.length);
  for (let i = 0; i < output.length; i++) bytes[i] = output.charCodeAt(i);
  return bytes;
}
