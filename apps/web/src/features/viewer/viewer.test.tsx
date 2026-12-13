import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, unwrap } from "@/lib/api/client";
import { failNext } from "@/mocks/controls";
import { SEED } from "@/mocks/db/seed";
import { setupMockApi } from "@/mocks/test-utils";
import { BookViewer } from ".";
import type { PdfPagesProps } from "./pdf-pages";

let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// The real pages need a browser. This stand-in reports a 3-page book and shows what it was asked to do.
let lastProps: PdfPagesProps | null = null;
vi.mock("./pdf-pages", () => ({
  PdfPages: (props: PdfPagesProps) => {
    lastProps = props;
    const { onLoaded, onSettled, onScaleChange, zoom } = props;
    // Like the real pages: a chosen zoom is the scale in use.
    useEffect(() => {
      if (zoom.mode === "custom") onScaleChange(zoom.value);
    }, [zoom, onScaleChange]);
    useEffect(() => {
      onLoaded(3);
      onSettled();
    }, [onLoaded, onSettled]);
    return (
      <div data-testid="pages">
        start {props.startPage}, jump {props.jump?.page ?? "none"}, zoom {props.zoom.mode}
      </div>
    );
  },
}));

setupMockApi();

beforeEach(() => {
  search = "";
  lastProps = null;
});

function renderViewer(id: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <BookViewer documentId={id} />
    </QueryClientProvider>,
  );
}

const pagesText = () => screen.findByTestId("pages");

describe("BookViewer states", () => {
  it("says when the book can't be found", async () => {
    renderViewer("00000000-0000-4000-8000-0000000000ff");
    expect(
      await screen.findByRole("heading", { name: "We couldn't find this book" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to your library" })).toHaveAttribute(
      "href",
      "/library",
    );
  });

  it("waits for a book that is still being read", async () => {
    renderViewer(SEED.documents.economicsChapter);
    expect(await screen.findByRole("heading", { name: "Reading your book…" })).toBeVisible();
    expect(screen.queryByTestId("pages")).toBeNull();
    expect(screen.getByRole("link", { name: /Back to/ })).toBeVisible();
  });

  it("gives the reason when a book could not be read", async () => {
    renderViewer(SEED.documents.scannedHandout);
    expect(
      await screen.findByRole("heading", { name: "This book couldn't be read" }),
    ).toBeVisible();
    expect(screen.getByText(/clearer copy/)).toBeVisible();
  });

  it("explains a failure to reach the book, and tries again", async () => {
    failNext({ status: 500, code: "internal_error", path: "/view-url" });
    renderViewer(SEED.documents.microeconomics);
    expect(
      await screen.findByRole("heading", { name: "We couldn't open this book" }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await pagesText()).toBeVisible();
  });
});

describe("BookViewer reading", () => {
  it("shows the title, the page count and a way back to the shelf", async () => {
    renderViewer(SEED.documents.microeconomics);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Microeconomics Summary" }),
    ).toBeVisible();
    expect(await screen.findByRole("link", { name: "Back to Economics" })).toHaveAttribute(
      "href",
      `/shelves/${SEED.shelves.economics}`,
    );
    expect(await screen.findByText("of 3")).toBeVisible();
  });

  it("starts at the remembered page and zoom", async () => {
    renderViewer(SEED.documents.cellBiology);
    expect(await pagesText()).toHaveTextContent("start 2");
    expect(lastProps?.zoom).toEqual({ mode: "custom", value: 1 });
  });

  it("starts at page 1, fitted to the width, for a book never opened", async () => {
    renderViewer(SEED.documents.microeconomics);
    expect(await pagesText()).toHaveTextContent("start 1");
    expect(lastProps?.zoom.mode).toBe("fit_width");
  });

  it("lets a ?page= link beat the remembered page, and caps it at the last page", async () => {
    search = "page=1";
    const first = renderViewer(SEED.documents.cellBiology);
    expect(await pagesText()).toHaveTextContent("start 1");
    first.unmount();

    search = "page=99";
    renderViewer(SEED.documents.cellBiology);
    await waitFor(() => expect(screen.getByTestId("pages")).toHaveTextContent("start 3"));
  });

  it("moves with the page buttons and the page box, within the book", async () => {
    renderViewer(SEED.documents.microeconomics);
    await pagesText();
    const user = userEvent.setup();
    const previous = screen.getByRole("button", { name: "Previous" });
    const next = screen.getByRole("button", { name: "Next" });
    expect(previous).toBeDisabled();

    await user.click(next);
    expect(screen.getByTestId("pages")).toHaveTextContent("jump 2");

    const box = screen.getByRole("textbox", { name: "Page" });
    await user.clear(box);
    await user.type(box, "40{Enter}");
    expect(screen.getByTestId("pages")).toHaveTextContent("jump 3");

    await user.clear(box);
    await user.type(box, "0{Enter}");
    expect(screen.getByTestId("pages")).toHaveTextContent("jump 1");

    await user.clear(box);
    await user.type(box, "abc{Enter}");
    expect(screen.getByTestId("pages")).toHaveTextContent("jump 1");
  });

  it("follows the page the reader scrolls to", async () => {
    renderViewer(SEED.documents.microeconomics);
    await pagesText();
    lastProps?.onPageChange(3);
    expect(await screen.findByRole("textbox", { name: "Page" })).toHaveValue("3");
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("saves the place a moment after the reader stops, and leaves the zoom to the reader", async () => {
    renderViewer(SEED.documents.microeconomics);
    await pagesText();
    lastProps?.onScaleChange(1.5);
    lastProps?.onPageChange(2);
    const read = () =>
      unwrap(
        apiClient.GET("/documents/{id}/reading-state", {
          params: { path: { id: SEED.documents.microeconomics } },
        }),
      );
    await waitFor(
      async () => expect(await read()).toMatchObject({ last_page: 2, zoom_mode: "fit_width" }),
      {
        timeout: 3000,
      },
    );
    expect((await read()).zoom).toBeCloseTo(1.5, 5);

    await userEvent.click(screen.getByRole("button", { name: "Larger" }));
    await waitFor(
      async () => expect(await read()).toMatchObject({ zoom_mode: "custom", zoom: 2 }),
      {
        timeout: 3000,
      },
    );
  });
});

describe("BookViewer marks", () => {
  const BOOK = SEED.documents.microeconomics;
  const highlightsOfBook = async () =>
    (await unwrap(apiClient.GET("/documents/{id}/highlights", { params: { path: { id: BOOK } } })))
      .items;
  const part = (page: number) => ({
    page,
    rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
    text: `Text on page ${page}`,
  });

  it("offers colours for a selection and saves one highlight per page", async () => {
    renderViewer(BOOK);
    await pagesText();
    const before = (await highlightsOfBook()).length;
    act(() => lastProps?.onSelect([part(1), part(2)]));
    expect(screen.getByRole("toolbar", { name: "Highlight the selected text" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Pink" }));
    await waitFor(async () => expect(await highlightsOfBook()).toHaveLength(before + 2));
    await waitFor(() => expect(screen.queryByRole("toolbar")).toBeNull());
  });

  it("adds a note by highlighting and opening the editor", async () => {
    renderViewer(BOOK);
    await pagesText();
    act(() => lastProps?.onSelect([part(1)]));
    await userEvent.click(screen.getByRole("button", { name: "Add a note" }));
    expect(await screen.findByLabelText("Note on this highlight")).toBeVisible();
  });

  it("opens the highlight that was clicked on the page", async () => {
    renderViewer(BOOK);
    await pagesText();
    const [first] = await highlightsOfBook();
    const rect = first?.rects[0];
    await waitFor(() => {
      act(() =>
        lastProps?.onPageClick(first?.page ?? 0, (rect?.x ?? 0) + 0.01, (rect?.y ?? 0) + 0.001),
      );
      expect(screen.getByLabelText("Note on this highlight")).toBeVisible();
    });
  });

  it("keeps the selection when saving fails", async () => {
    renderViewer(BOOK);
    await pagesText();
    act(() => lastProps?.onSelect([part(1)]));
    failNext({ status: 500, code: "internal_error", path: "/highlights" });
    await userEvent.click(screen.getByRole("button", { name: "Blue" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Blue" })).toBeEnabled());
    expect(screen.getByRole("toolbar")).toBeVisible();
  });
});
