"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Document, Page } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import { cn } from "@/lib/utils";
import "./pdf-setup";
import {
  fractionInPage,
  jumpTop,
  layoutPages,
  offsetOf,
  PAGE_GAP,
  pageAtOffset,
  visibleRange,
  type PageSize,
} from "./page-layout";
import { readSelection, type PageSelection } from "./selection";
import { fitWidthScale, type ZoomSetting } from "./zoom";

/** How far past the screen pages are drawn, in screen heights, so scrolling never shows a blank page. */
const BUFFER_SCREENS = 1;
/** A jump leaves this much space above the page it lands on. */
const MARGIN = 8;
/** The page at this distance below the top edge is "the current page". Larger than MARGIN, so a jump always lands on its page even when scroll positions are rounded. */
const PROBE = 24;
/** Wait for a selection to settle before offering to highlight it. */
const SELECT_DELAY_MS = 200;
const A4: PageSize = { width: 595, height: 842 };
/** Space under the last page, so its final lines scroll clear of the button that floats there. */
const FOOT = 80;

/** Asks for a page. Every request is a new object, so asking for the same page twice scrolls twice. */
export interface JumpRequest {
  page: number;
  /** How far down the page to show, from 0 to 1. Without it, the top of the page. */
  at?: number | undefined;
}

export interface PdfPagesProps {
  url: string;
  title: string;
  zoom: ZoomSetting;
  /** Page to show first. */
  startPage: number;
  jump: JumpRequest | null;
  onPageChange: (page: number) => void;
  /** Reports the scale in use, which for "fit to width" depends on the room available. */
  onScaleChange: (scale: number) => void;
  onLoaded: (pageCount: number) => void;
  /** Called once the start page is in place. Saving the position before this would lose it. */
  onSettled: () => void;
  onError: () => void;
  /** What is drawn over a page, such as highlights. */
  renderOverlay: (page: number) => ReactNode;
  /** Called when the selected text changes; with nothing when the selection goes away. */
  onSelect: (selection: PageSelection[]) => void;
  /** A click on a page, as fractions of its width and height. */
  onPageClick: (page: number, x: number, y: number) => void;
}

/**
 * The pages of one book in a scrolling area. Only the pages near the screen are drawn; every page has
 * its place reserved, so the scroll bar is right and a 300-page book stays quick.
 */
export function PdfPages({
  url,
  title,
  zoom,
  startPage,
  jump,
  onPageChange,
  onScaleChange,
  onLoaded,
  onSettled,
  onError,
  renderOverlay,
  onSelect,
  onPageClick,
}: PdfPagesProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [pageCount, setPageCount] = useState(0);
  const [sizes, setSizes] = useState<ReadonlyMap<number, PageSize>>(new Map());
  const [span, setWindow] = useState({ first: 1, last: 0 });
  const settled = useRef(false);
  const current = useRef(1);
  /** Where the reader is inside the current page, kept so a zoom or resize does not lose the place. */
  const anchor = useRef({ page: 1, fraction: 0 });

  const fallback = sizes.get(1) ?? A4;
  const scale = zoom.mode === "fit_width" ? fitWidthScale(room.width, fallback.width) : zoom.value;
  const layout = useMemo(
    () => layoutPages(pageCount, sizes, fallback, scale),
    [pageCount, sizes, fallback, scale],
  );

  useEffect(() => {
    onScaleChange(scale);
  }, [scale, onScaleChange]);

  // Follow the size of the scrolling area: it changes when the assistant opens or the divider moves.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setRoom({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const refresh = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    const top = element.scrollTop;
    const page = pageAtOffset(layout, top + PROBE);
    anchor.current = { page, fraction: fractionInPage(layout, top + PROBE) };
    if (page !== current.current) {
      current.current = page;
      if (settled.current) onPageChange(page);
    }
    const next = visibleRange(
      layout,
      top,
      element.clientHeight,
      element.clientHeight * BUFFER_SCREENS,
    );
    setWindow((old) => (old.first === next.first && old.last === next.last ? old : next));
  }, [layout, onPageChange]);

  // Put the start page in place as soon as the pages have a layout.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || settled.current || pageCount === 0 || room.height === 0) return;
    element.scrollTop = offsetOf(layout, startPage) - MARGIN;
    current.current = startPage;
    anchor.current = { page: startPage, fraction: 0 };
    settled.current = true;
    refresh();
    onSettled();
  }, [layout, pageCount, room.height, startPage, refresh, onSettled]);

  // A zoom or resize keeps the reader at the same place in the same page.
  const lastScale = useRef(scale);
  useLayoutEffect(() => {
    if (lastScale.current === scale) return;
    lastScale.current = scale;
    const element = scroller.current;
    if (!element || !settled.current) return;
    element.scrollTop = offsetOf(layout, anchor.current.page, anchor.current.fraction) - PROBE;
    refresh();
  }, [scale, layout, refresh]);

  // Jump when asked: the page buttons, the page box, a `?page=` link.
  const lastJump = useRef<JumpRequest | null>(null);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!jump || jump === lastJump.current || !element || !settled.current) return;
    lastJump.current = jump;
    element.scrollTop = jumpTop(layout, jump.page, jump.at ?? 0, element.clientHeight, MARGIN);
    refresh();
  }, [jump, layout, refresh, pageCount]);

  // Scrolling and layout changes redraw the window of pages, at most once per frame.
  const frame = useRef(0);
  const onScroll = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(refresh);
  }, [refresh]);
  useEffect(() => {
    refresh();
    return () => cancelAnimationFrame(frame.current);
  }, [refresh]);

  // Report the selection once it has stopped changing.
  useEffect(() => {
    let timer = 0;
    const handle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const element = scroller.current;
        const selection = window.getSelection();
        if (element && selection) onSelect(readSelection(element, selection));
      }, SELECT_DELAY_MS);
    };
    document.addEventListener("selectionchange", handle);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", handle);
    };
  }, [onSelect]);

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (window.getSelection()?.isCollapsed === false || !(event.target instanceof Element)) return;
    const page = event.target.closest<HTMLElement>("[data-page]");
    if (!page) return;
    const box = page.getBoundingClientRect();
    onPageClick(
      Number(page.dataset.page),
      (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height,
    );
  };

  const remember = useCallback((page: number, size: PageSize) => {
    setSizes((old) => {
      const known = old.get(page);
      if (
        known &&
        Math.abs(known.width - size.width) < 0.5 &&
        Math.abs(known.height - size.height) < 0.5
      ) {
        return old;
      }
      return new Map(old).set(page, size);
    });
  }, []);

  const width = Math.max(room.width, layout.widest + 32);
  // Room below the last page, so that every page, the last included, can be scrolled to the top.
  const lastHeight = layout.heights[layout.heights.length - 1] ?? 0;
  const height = layout.total + Math.max(FOOT, room.height - lastHeight - 2 * PAGE_GAP);

  return (
    <div
      ref={scroller}
      onScroll={onScroll}
      onClick={onClick}
      role="region"
      aria-label={`Pages of ${title}`}
      tabIndex={0}
      className="h-full overflow-auto bg-muted focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
    >
      <Document
        file={url}
        suspense={false}
        loading={null}
        error={null}
        noData={null}
        onLoadError={onError}
        onSourceError={onError}
        onLoadSuccess={async (pdf) => {
          try {
            const first = await pdf.getPage(1);
            const view = first.getViewport({ scale: 1 });
            remember(1, { width: view.width, height: view.height });
          } catch {
            onError();
            return;
          }
          setPageCount(pdf.numPages);
          onLoaded(pdf.numPages);
        }}
      >
        <div className="relative" style={{ width, height }}>
          {layout.tops.map((top, index) => {
            const page = index + 1;
            const pageWidth = layout.widths[index] ?? 0;
            const drawn = page >= span.first && page <= span.last;
            return (
              <div
                key={page}
                data-page={page}
                role="group"
                aria-label={`Page ${page}`}
                className={cn("absolute bg-white shadow-md", !drawn && "border border-border")}
                style={{
                  top,
                  left: (width - pageWidth) / 2,
                  width: pageWidth,
                  height: layout.heights[index] ?? 0,
                }}
              >
                {drawn ? (
                  <Page
                    pageNumber={page}
                    width={pageWidth}
                    renderAnnotationLayer={false}
                    loading={null}
                    onLoadSuccess={(loaded) =>
                      remember(page, { width: loaded.originalWidth, height: loaded.originalHeight })
                    }
                  />
                ) : null}
                {drawn ? renderOverlay(page) : null}
              </div>
            );
          })}
        </div>
      </Document>
    </div>
  );
}
