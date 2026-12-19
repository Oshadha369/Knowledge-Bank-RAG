import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import type { Document } from "@/lib/api/types";
import { SEED } from "@/mocks/db/seed";
import { server } from "@/mocks/server";
import { setupMockApi } from "@/mocks/test-utils";
import { BookSearchForm, SearchResults, ShelfBooks } from ".";
import { BookItem } from "./book-item";
import { useBookView } from "./book-view-store";

const push = vi.fn();
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

setupMockApi();

beforeEach(() => {
  push.mockClear();
  search = "";
  useBookView.setState({ layout: "grid" });
});

function renderWithApp(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      {ui}
      <Toaster />
    </QueryClientProvider>,
  );
}

const book = (name: string) => screen.findByRole("heading", { level: 3, name });
async function bookCard(name: string) {
  const card = (await book(name)).closest("li");
  if (!card) throw new Error("no card");
  return card;
}
async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name: `Options for ${name}` }));
}

function doc(overrides: Partial<Document> = {}): Document {
  return {
    id: "00000000-0000-4000-8000-0000000000aa",
    shelf_id: SEED.shelves.biology,
    name: "Sample book",
    original_filename: "sample.pdf",
    mime_type: "application/pdf",
    size_bytes: 2_500_000,
    status: "ready",
    error_message: null,
    page_count: 12,
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("a book on its own", () => {
  it("says what it is: kind, size, pages and date", () => {
    renderWithApp(
      <ul>
        <BookItem document={doc()} layout="grid" />
      </ul>,
    );
    expect(screen.getByText(/PDF · 2.4 MB · 12 pages/)).toBeInTheDocument();
    expect(screen.getByText(/Added /)).toBeInTheDocument();
  });

  it.each([
    ["uploading", "Uploading"],
    ["processing", "Reading your book…"],
    ["ready", "Ready"],
    ["failed", "Couldn't read this book"],
  ] as const)("shows the %s status in words", (status, words) => {
    renderWithApp(
      <ul>
        <BookItem document={doc({ status })} layout="list" />
      </ul>,
    );
    expect(screen.getByText(words)).toBeInTheDocument();
  });

  it("opens a ready book from its name and from an Open button, and only a ready one", () => {
    const { rerender } = renderWithApp(
      <ul>
        <BookItem document={doc({ id: "abc", name: "Notes", status: "ready" })} layout="grid" />
      </ul>,
    );
    expect(screen.getByRole("link", { name: "Notes" })).toHaveAttribute("href", "/documents/abc");
    expect(screen.getByRole("link", { name: "Open Notes" })).toHaveAttribute(
      "href",
      "/documents/abc",
    );

    for (const status of ["uploading", "processing", "failed"] as const) {
      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <ul>
            <BookItem document={doc({ id: "abc", name: "Notes", status })} layout="grid" />
          </ul>
        </QueryClientProvider>,
      );
      expect(screen.queryByRole("link", { name: /Notes/ })).toBeNull();
    }
  });

  it("explains a failure and offers to try again", () => {
    renderWithApp(
      <ul>
        <BookItem
          document={doc({
            status: "failed",
            error_message: "Try a clearer copy.",
            page_count: null,
          })}
          layout="grid"
        />
      </ul>,
    );
    expect(screen.getByText("Try a clearer copy.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try again/ })).toBeInTheDocument();
  });

  it("keeps a very long name inside its card and available in full", () => {
    const name = "A".repeat(30) + " " + "very-long-unbroken-name-".repeat(8);
    renderWithApp(
      <ul>
        <BookItem document={doc({ name })} layout="grid" />
      </ul>,
    );
    expect(screen.getByRole("heading", { level: 3 })).toHaveAttribute("title", name);
  });

  it("names the shelf in search results", () => {
    renderWithApp(
      <ul>
        <BookItem document={doc()} layout="list" shelf={{ id: "s1", name: "Biology" }} />
      </ul>,
    );
    expect(screen.getByRole("link", { name: "Biology" })).toHaveAttribute("href", "/shelves/s1");
  });
});

describe("books on a shelf", () => {
  it("lists them with their kind and status", async () => {
    renderWithApp(<ShelfBooks shelfId={SEED.shelves.biology} />);
    expect(await book("Cell Biology Notes")).toBeInTheDocument();
    expect(await book("Cell Biology Lecture Slides")).toBeInTheDocument();
    expect(screen.getByText(/PowerPoint/)).toBeInTheDocument();
  });

  it("shows an empty shelf kindly", async () => {
    server.use(
      http.get("*/shelves/:id/documents", () =>
        HttpResponse.json({ items: [], next_cursor: null }),
      ),
    );
    renderWithApp(<ShelfBooks shelfId={SEED.shelves.biology} />);
    expect(
      await screen.findByRole("heading", { name: "No books on this shelf yet" }),
    ).toBeInTheDocument();
  });

  it("filters by name, says when nothing matches, and clears", async () => {
    const user = userEvent.setup();
    renderWithApp(<ShelfBooks shelfId={SEED.shelves.biology} />);
    await book("Cell Biology Notes");
    await user.type(screen.getByLabelText("Find a book on this shelf"), "slides");
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { level: 3, name: "Cell Biology Notes" }),
      ).not.toBeInTheDocument(),
    );
    expect(await book("Cell Biology Lecture Slides")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Find a book on this shelf"));
    await user.type(screen.getByLabelText("Find a book on this shelf"), "zzz");
    expect(await screen.findByRole("heading", { name: "No books match" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all books" }));
    expect(await book("Cell Biology Notes")).toBeInTheDocument();
  });

  it("switches between cards and a list, and remembers the choice", async () => {
    const user = userEvent.setup();
    renderWithApp(<ShelfBooks shelfId={SEED.shelves.biology} />);
    await book("Cell Biology Notes");
    expect(screen.getByRole("button", { name: "Cards" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "List" }));
    expect(screen.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
    expect(useBookView.getState().layout).toBe("list");
  });

  it("loads a long shelf a page at a time", async () => {
    const many = Array.from({ length: 45 }, (_, index) =>
      doc({
        id: `00000000-0000-4000-8000-${String(1000 + index).padStart(12, "0")}`,
        name: `Book ${index + 1}`,
      }),
    );
    server.use(
      http.get("*/shelves/:id/documents", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        const start = cursor ? Number(cursor) : 0;
        const items = many.slice(start, start + 30);
        return HttpResponse.json({
          items,
          next_cursor: start + 30 < many.length ? String(start + 30) : null,
        });
      }),
    );
    const user = userEvent.setup();
    renderWithApp(<ShelfBooks shelfId={SEED.shelves.biology} />);
    expect(await book("Book 30")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3, name: "Book 31" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show more books" }));
    expect(await book("Book 45")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more books" })).not.toBeInTheDocument();
  });

  it("shows a friendly error with a way to try again", async () => {
    server.use(
      http.get("*/shelves/:id/documents", () =>
        HttpResponse.json(
          { error: { code: "internal_error", message: "x", request_id: "r" } },
          { status: 500 },
        ),
      ),
    );
    renderWithApp(<ShelfBooks shelfId={SEED.shelves.biology} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/went wrong on our side/i);
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("actions", () => {
  it("renames a book, refuses an empty name, and keeps the name if saving fails", async () => {
    const user = userEvent.setup();
    renderWithApp(<ShelfBooks shelfId={SEED.shelves.biology} />);
    await openMenu(user, "Cell Biology Notes");
    await user.click(await screen.findByRole("menuitem", { name: /Rename/ }));
    const field = screen.getByLabelText("Book name");
    await user.clear(field);
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(await screen.findByText("Give your book a name.")).toBeInTheDocument();

    server.use(
      http.patch("*/documents/:id", () =>
        HttpResponse.json(
          { error: { code: "internal_error", message: "x", request_id: "r" } },
          { status: 500 },
        ),
      ),
    );
    await user.type(field, "Renamed notes");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(await screen.findByText(/went wrong on our side/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Book name")).toHaveValue("Renamed notes");

    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(await book("Renamed notes")).toBeInTheDocument();
  });

  it("moves a book to another shelf, and it leaves this one", async () => {
    const user = userEvent.setup();
    renderWithApp(<ShelfBooks shelfId={SEED.shelves.biology} />);
    await openMenu(user, "Cell Biology Notes");
    await user.click(await screen.findByRole("menuitem", { name: /Move to another shelf/ }));
    const dialog = await screen.findByRole("dialog", { name: "Move this book" });
    expect(within(dialog).queryByRole("radio", { name: /Biology/ })).not.toBeInTheDocument();
    const move = within(dialog).getByRole("button", { name: "Move book" });
    expect(move).toBeDisabled();
    await user.click(await within(dialog).findByRole("radio", { name: /History/ }));
    await user.click(move);
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { level: 3, name: "Cell Biology Notes" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("asks before deleting, says what goes with the book, and deletes only when confirmed", async () => {
    const user = userEvent.setup();
    renderWithApp(<ShelfBooks shelfId={SEED.shelves.biology} />);
    await openMenu(user, "Cell Biology Notes");
    await user.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    const dialog = await screen.findByRole("alertdialog", {
      name: /Delete "Cell Biology Notes"\?/,
    });
    expect(dialog).toHaveTextContent(/highlights, notes and bookmarks/);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await book("Cell Biology Notes")).toBeInTheDocument();

    await openMenu(user, "Cell Biology Notes");
    await user.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete book" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { level: 3, name: "Cell Biology Notes" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("tries a failed book again", async () => {
    const user = userEvent.setup();
    renderWithApp(<ShelfBooks shelfId={SEED.shelves.history} />);
    const card = await bookCard("Scanned Handout");
    expect(within(card).getByText(/couldn't read the text/i)).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: /Try again/ }));
    await waitFor(async () => {
      const refreshed = await bookCard("Scanned Handout");
      expect(within(refreshed).queryByText("Couldn't read this book")).not.toBeInTheDocument();
    });
  });

  it("downloads the original file", async () => {
    const user = userEvent.setup();
    const clicked: { href: string; download: string }[] = [];
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download });
    };
    try {
      renderWithApp(<ShelfBooks shelfId={SEED.shelves.biology} />);
      await openMenu(user, "Cell Biology Notes");
      await user.click(await screen.findByRole("menuitem", { name: /Download/ }));
      await waitFor(() => expect(clicked).toHaveLength(1));
      expect(clicked[0]?.download).toBe("cell-biology-notes.pdf");
      expect(clicked[0]?.href).toContain("/download");
    } finally {
      HTMLAnchorElement.prototype.click = original;
    }
  });
});

describe("search", () => {
  it("sends the words to the results page", async () => {
    const user = userEvent.setup();
    renderWithApp(<BookSearchForm />);
    await user.type(screen.getByLabelText("Search all your books"), "cell bio");
    await user.keyboard("{Enter}");
    expect(push).toHaveBeenCalledWith("/search?q=cell%20bio");
  });

  it("does nothing for an empty search", async () => {
    const user = userEvent.setup();
    renderWithApp(<BookSearchForm />);
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(push).not.toHaveBeenCalled();
  });

  it("finds books on every shelf and says where each one is", async () => {
    search = "q=summary";
    renderWithApp(<SearchResults />);
    const card = await bookCard("Microeconomics Summary");
    expect(within(card).getByRole("link", { name: "Economics" })).toBeInTheDocument();
  });

  it("says when nothing matches", async () => {
    search = "q=zzzz";
    renderWithApp(<SearchResults />);
    expect(await screen.findByRole("heading", { name: "No books match" })).toBeInTheDocument();
  });

  it("asks for words when there are none", () => {
    renderWithApp(<SearchResults />);
    expect(screen.getByText(/Type part of a book's name/)).toBeInTheDocument();
  });
});
