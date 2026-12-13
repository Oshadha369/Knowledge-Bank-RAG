"use client";

import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  FileQuestion,
  Hourglass,
  MoveHorizontal,
  NotebookPen,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { notify } from "@/components/notify";
import {
  AnnotationPanel,
  BookmarkButton,
  highlightAt,
  HighlightLayer,
  KeepDrafts,
  SelectionBar,
  useCreateHighlight,
  useHighlights,
  type PanelState,
} from "@/features/annotations";
import { useDocument, useDownloadDocument } from "@/features/documents";
import { useShelves } from "@/features/shelves";
import { ApiError } from "@/lib/api/client";
import type { Document, HighlightColor } from "@/lib/api/types";
import type { JumpRequest } from "./pdf-pages";
import { usePageRequests } from "@/lib/page-requests";
import type { PageSelection } from "./selection";
import { saveReadingState, toZoomSetting, useReadingState, useViewUrl } from "./viewer-queries";
import { formatZoom, parsePageParam, stepZoom, type ZoomSetting } from "./zoom";

// The page reader needs the browser, so it is loaded there and never on the server.
const PdfPages = dynamic(() => import("./pdf-pages").then((module) => module.PdfPages), {
  ssr: false,
  loading: () => <ListSkeleton rows={2} label="Opening your book…" />,
});

const SAVE_DELAY_MS = 800;
/** The side panel sits beside the pages only when this leaves them enough room. */
const PANEL_BESIDE_FROM = 900;

function BackLink({ document }: { document?: Document | undefined }) {
  const shelves = useShelves();
  const shelf = document ? shelves.data?.find((item) => item.id === document.shelf_id) : undefined;
  return (
    <Button asChild variant="outline">
      <Link href={document ? `/shelves/${document.shelf_id}` : "/library"}>
        <ArrowLeft aria-hidden="true" />
        {/* A phone has room for "Back" only; the rest is still read out. */}
        <span>
          Back{" "}
          <span className="max-sm:sr-only">
            {shelf ? `to ${shelf.name}` : document ? "to the shelf" : "to your library"}
          </span>
        </span>
      </Link>
    </Button>
  );
}

function Message({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-xl p-4 md:p-8">{children}</div>;
}

/** Opens one book. Handles every way that can go wrong before and while the pages show. */
export function BookViewer({ documentId }: { documentId: string }) {
  const document = useDocument(documentId);

  if (document.isPending) {
    return (
      <Message>
        <ListSkeleton rows={2} label="Opening your book…" />
      </Message>
    );
  }
  if (document.isError) {
    const missing = document.error instanceof ApiError && document.error.status === 404;
    return (
      <Message>
        {missing ? (
          <EmptyState
            icon={FileQuestion}
            title="We couldn't find this book"
            description="It may have been deleted or moved to a library you can't open."
            action={<BackLink />}
          />
        ) : (
          <div className="flex flex-col gap-4">
            <ErrorState
              error={document.error}
              title="We couldn't open this book"
              onRetry={() => void document.refetch()}
            />
            <BackLink />
          </div>
        )}
      </Message>
    );
  }

  const book = document.data;
  if (book.status === "uploading" || book.status === "processing") {
    return (
      <Message>
        <EmptyState
          icon={Hourglass}
          title="Reading your book…"
          description="This can take a minute. It will open by itself when it is ready."
          action={<BackLink document={book} />}
        />
      </Message>
    );
  }
  if (book.status === "failed") {
    return (
      <Message>
        <EmptyState
          icon={FileQuestion}
          title="This book couldn't be read"
          description={
            book.error_message ?? "Go back to the shelf to try again, or add the book again."
          }
          action={<BackLink document={book} />}
        />
      </Message>
    );
  }
  return <ReadyBook book={book} />;
}

function ReadyBook({ book }: { book: Document }) {
  const viewUrl = useViewUrl(book.id, true);
  const reading = useReadingState(book.id);
  const download = useDownloadDocument();
  const [attempt, setAttempt] = useState(0);
  const [broken, setBroken] = useState(false);

  const reopen = () => {
    setBroken(false);
    setAttempt((count) => count + 1);
    void viewUrl.refetch();
  };

  if (viewUrl.isPending || reading.isPending) {
    return (
      <Message>
        <ListSkeleton rows={2} label="Opening your book…" />
      </Message>
    );
  }
  if (viewUrl.isError || broken) {
    return (
      <Message>
        <div className="flex flex-col gap-4">
          {viewUrl.isError ? (
            <ErrorState error={viewUrl.error} title="We couldn't open this book" onRetry={reopen} />
          ) : (
            <div
              role="alert"
              className="flex flex-col items-start gap-3 rounded-lg border-2 border-destructive bg-destructive/5 p-5"
            >
              <h2 className="font-heading text-xl font-semibold text-destructive">
                We couldn&apos;t open this book
              </h2>
              <p>
                The file may be damaged. You can try again, or save the original to your computer
                and open it there.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={reopen}>
                  Try again
                </Button>
                <Button
                  variant="outline"
                  disabled={download.isPending}
                  onClick={() => download.mutate(book)}
                >
                  <Download aria-hidden="true" /> Save the original
                </Button>
              </div>
            </div>
          )}
          <BackLink document={book} />
        </div>
      </Message>
    );
  }

  const state = reading.data ?? null;
  return (
    <Reader
      key={attempt}
      book={book}
      url={viewUrl.data.url}
      saved={state ? { page: state.last_page, zoom: toZoomSetting(state) } : null}
      onBroken={() => setBroken(true)}
    />
  );
}

const DEFAULT_ZOOM: ZoomSetting = { mode: "fit_width", value: 1 };

function Reader({
  book,
  url,
  saved,
  onBroken,
}: {
  book: Document;
  url: string;
  saved: { page: number; zoom: ZoomSetting } | null;
  onBroken: () => void;
}) {
  const params = useSearchParams();
  const [pageCount, setPageCount] = useState(book.page_count ?? 0);
  const linkedPage = parsePageParam(params.get("page"), pageCount || book.page_count || 1);
  // Goes up when the same link is chosen again, such as a source selected a second time.
  const askedAgain = usePageRequests((state) => (state.documentId === book.id ? state.count : 0));
  const fromLink = useMemo<JumpRequest | null>(
    () => (linkedPage === null ? null : { page: linkedPage }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new object is what scrolls again.
    [linkedPage, askedAgain],
  );
  const startPage = linkedPage ?? Math.max(1, saved?.page ?? 1);

  const [reported, setReported] = useState<number | null>(null);
  const [zoomChoice, setZoomChoice] = useState<ZoomSetting | null>(null);
  const [scale, setScale] = useState(1);
  const [typed, setTyped] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ jump: JumpRequest; link: JumpRequest | null } | null>(null);
  const [settled, setSettled] = useState(false);

  const page = reported ?? startPage;
  const zoom = zoomChoice ?? saved?.zoom ?? DEFAULT_ZOOM;
  // A newer `?page=` link beats an earlier click on the buttons, and the other way round.
  const jump = asked && asked.link === fromLink ? asked.jump : fromLink;
  const total = pageCount || book.page_count || 1;

  const goTo = (target: number, at?: number) => {
    const clamped = Math.min(total, Math.max(1, Math.round(target)));
    setAsked({ jump: { page: clamped, at }, link: fromLink });
  };

  // ---- Marks: highlights, bookmarks and notes ----
  const highlights = useHighlights(book.id);
  const createHighlight = useCreateHighlight(book.id);
  const [selection, setSelection] = useState<PageSelection[]>([]);
  const [marksOpen, setMarksOpen] = useState(false);
  const marksButton = useRef<HTMLButtonElement>(null);
  const [marks, setMarks] = useState<PanelState>({
    tab: "highlights",
    activeId: null,
    editingId: null,
  });
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [beside, setBeside] = useState(false);

  useEffect(() => {
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setBeside(entry.contentRect.width >= PANEL_BESIDE_FROM);
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [root]);

  const onSelect = useCallback((next: PageSelection[]) => {
    // Tabbing into the highlight choices must not make them disappear.
    if (next.length === 0 && window.document.activeElement?.closest("[data-selection-bar]")) return;
    setSelection(next);
  }, []);

  const clearSelection = () => {
    window.getSelection()?.removeAllRanges();
    setSelection([]);
  };

  const openHighlight = (id: string) => {
    setMarks({ tab: "highlights", activeId: id, editingId: id });
    setMarksOpen(true);
  };

  /** One highlight per page of the selection (P-03). A page that fails stays selected for retrying. */
  const highlightSelection = async (color: HighlightColor, withNote: boolean) => {
    let first: string | null = null;
    try {
      for (const part of selection) {
        const created = await createHighlight.mutateAsync({
          page: part.page,
          rects: part.rects,
          color,
          ...(part.text ? { text_excerpt: part.text } : {}),
        });
        first ??= created.id;
        setSelection((left) => left.filter((item) => item !== part));
      }
      clearSelection();
      if (withNote && first) openHighlight(first);
    } catch (error) {
      notify.error(error);
    }
  };

  const panel = (
    <AnnotationPanel
      documentId={book.id}
      state={marks}
      onChange={setMarks}
      onGoTo={(target, at) => {
        goTo(target, at);
        if (!beside) setMarksOpen(false);
      }}
    />
  );

  const submitPage = (event: FormEvent) => {
    event.preventDefault();
    const value = Number(typed);
    if (typed !== null && typed.trim() !== "" && Number.isFinite(value)) goTo(value);
    setTyped(null);
  };

  const onLoaded = useCallback((count: number) => setPageCount(count), []);
  const onSettled = useCallback(() => setSettled(true), []);

  // Remember the place and zoom a moment after the reader stops, and once more on leaving.
  const latest = useRef({ page, zoom: scale, mode: zoom.mode });
  useEffect(() => {
    latest.current = { page, zoom: scale, mode: zoom.mode };
  });
  const unsaved = useRef(false);
  const flush = useCallback(() => {
    if (!unsaved.current) return;
    unsaved.current = false;
    const { page: lastPage, zoom: lastZoom, mode } = latest.current;
    saveReadingState(book.id, lastPage, lastZoom, mode).catch(() => {
      // Losing a bookmark-less position is not worth interrupting the reader for.
    });
  }, [book.id]);
  useEffect(() => {
    if (!settled) return;
    unsaved.current = true;
    const timer = window.setTimeout(flush, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [settled, page, scale, zoom.mode, flush]);
  useEffect(() => flush, [flush]);

  return (
    <KeepDrafts>
      <div ref={setRoot} className="relative flex h-full flex-col">
        {/* Over the tools rather than the pages, so it never hides the text being highlighted. */}
        {selection.length > 0 ? (
          <div className="pointer-events-none absolute inset-x-2 top-2 z-20 flex justify-center">
            <SelectionBar
              busy={createHighlight.isPending}
              onHighlight={(color) => void highlightSelection(color, false)}
              onAddNote={() => void highlightSelection("yellow", true)}
              onCancel={clearSelection}
            />
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-background p-2 md:px-4 short:gap-y-1 short:py-1 short:[&_a]:px-2 max-sm:[&_button]:px-2 short:[&_button]:px-2">
          <BackLink document={book} />
          <h1
            title={book.name}
            className="min-w-0 flex-1 basis-40 truncate font-heading text-lg font-semibold short:basis-24"
          >
            {book.name}
          </h1>

          <div
            role="group"
            aria-label="Move between pages"
            className="flex flex-wrap items-center gap-1 sm:gap-2"
          >
            <Button variant="outline" disabled={page <= 1} onClick={() => goTo(page - 1)}>
              <ChevronUp aria-hidden="true" /> Previous
            </Button>
            <form onSubmit={submitPage} className="flex items-center gap-2">
              <label htmlFor="page-number" className="font-semibold max-sm:sr-only short:sr-only">
                Page
              </label>
              <Input
                id="page-number"
                inputMode="numeric"
                autoComplete="off"
                className="w-16 text-center sm:w-20"
                value={typed ?? String(page)}
                onChange={(event) => setTyped(event.target.value)}
                onFocus={(event) => event.target.select()}
                onBlur={() => setTyped(null)}
              />
              <span className="whitespace-nowrap">of {total}</span>
            </form>
            <Button variant="outline" disabled={page >= total} onClick={() => goTo(page + 1)}>
              <ChevronDown aria-hidden="true" /> Next
            </Button>
          </div>

          <div
            role="group"
            aria-label="Size of the pages"
            className="flex flex-wrap items-center gap-1 sm:gap-2"
          >
            <Button
              variant="outline"
              onClick={() => setZoomChoice({ mode: "custom", value: stepZoom(scale, -1) })}
            >
              <ZoomOut aria-hidden="true" /> Smaller
            </Button>
            <span aria-live="polite" className="text-center font-semibold sm:min-w-14">
              {formatZoom(scale)}
            </span>
            <Button
              variant="outline"
              onClick={() => setZoomChoice({ mode: "custom", value: stepZoom(scale, 1) })}
            >
              <ZoomIn aria-hidden="true" /> Larger
            </Button>
            <Button
              variant={zoom.mode === "fit_width" ? "secondary" : "outline"}
              aria-pressed={zoom.mode === "fit_width"}
              onClick={() => setZoomChoice({ mode: "fit_width", value: scale })}
            >
              <MoveHorizontal aria-hidden="true" />
              <span>
                Fit<span className="max-sm:sr-only"> width</span>
              </span>
            </Button>
          </div>

          <div role="group" aria-label="Your marks" className="flex items-center gap-2">
            <BookmarkButton documentId={book.id} page={page} />
            <Button
              ref={marksButton}
              variant={marksOpen ? "secondary" : "outline"}
              aria-expanded={marksOpen}
              onClick={() => setMarksOpen((open) => !open)}
            >
              <NotebookPen aria-hidden="true" /> My marks
            </Button>
          </div>
        </div>

        <p role="status" className="sr-only">
          {selection.length > 0 ? "Text selected. Highlight choices are above the pages." : ""}
        </p>
        <div className="flex min-h-0 flex-1">
          <div className="relative min-w-0 flex-1">
            <PdfPages
              url={url}
              title={book.name}
              zoom={zoom}
              startPage={startPage}
              jump={jump}
              onPageChange={setReported}
              onScaleChange={setScale}
              onLoaded={onLoaded}
              onSettled={onSettled}
              onError={onBroken}
              onSelect={onSelect}
              onPageClick={(clickedPage, x, y) => {
                const hit = highlightAt(highlights.data ?? [], clickedPage, x, y);
                if (hit) openHighlight(hit.id);
              }}
              renderOverlay={(shown) => (
                <HighlightLayer
                  highlights={(highlights.data ?? []).filter((item) => item.page === shown)}
                  activeId={marksOpen ? marks.activeId : null}
                />
              )}
            />
          </div>
          {marksOpen && beside ? (
            <aside
              aria-label="Marks in this book"
              className="flex w-88 shrink-0 flex-col gap-3 border-l border-border p-3 pb-20"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-heading text-xl font-semibold">My marks</h2>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setMarksOpen(false);
                    marksButton.current?.focus();
                  }}
                >
                  <X aria-hidden="true" /> Close
                </Button>
              </div>
              {panel}
            </aside>
          ) : null}
        </div>
        {!beside ? (
          <Sheet open={marksOpen} onOpenChange={setMarksOpen}>
            <SheetContent
              side="right"
              className="w-full max-w-md gap-3 p-3"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                marksButton.current?.focus();
              }}
            >
              <SheetTitle className="font-heading text-xl font-semibold">My marks</SheetTitle>
              <SheetDescription className="sr-only">
                Highlights, bookmarks and notes in this book
              </SheetDescription>
              {panel}
            </SheetContent>
          </Sheet>
        ) : null}
      </div>
    </KeepDrafts>
  );
}
