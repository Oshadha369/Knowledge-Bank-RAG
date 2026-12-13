import { toPageRects, type Box, type PageRect } from "./highlight-coords";

/** The most text a highlight keeps, as the contract allows. */
const EXCERPT_MAX = 5000;

export interface PageSelection {
  page: number;
  rects: PageRect[];
  text: string;
}

/**
 * What is selected on each page, as page fractions. A selection across pages gives one entry per
 * page (P-03). Only the text itself is measured: the boxes around whole elements are ignored.
 */
export function readSelection(root: HTMLElement, selection: Selection): PageSelection[] {
  if (selection.isCollapsed || selection.rangeCount === 0) return [];
  const range = selection.getRangeAt(0);
  const result: PageSelection[] = [];

  for (const page of root.querySelectorAll<HTMLElement>("[data-page]")) {
    const layer = page.querySelector(".textLayer");
    if (!layer || !range.intersectsNode(layer)) continue;
    const boxes: Box[] = [];
    const texts: string[] = [];
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!range.intersectsNode(node)) continue;
      const content = node.textContent ?? "";
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : content.length;
      if (end <= start) continue;
      const part = document.createRange();
      part.setStart(node, start);
      part.setEnd(node, end);
      texts.push(content.slice(start, end));
      boxes.push(...Array.from(part.getClientRects()));
    }
    const rects = toPageRects(boxes, page.getBoundingClientRect());
    if (rects.length === 0) continue;
    const text = texts.join(" ").replace(/\s+/g, " ").trim().slice(0, EXCERPT_MAX);
    result.push({ page: Number(page.dataset.page), rects, text });
  }
  return result;
}
