import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import type { Highlight } from "@/lib/api/types";
import { controls, failNext } from "@/mocks/controls";
import { SEED } from "@/mocks/db/seed";
import { setupMockApi } from "@/mocks/test-utils";
import {
  AnnotationPanel,
  BookmarkButton,
  highlightAt,
  KeepDrafts,
  NotesView,
  type PanelState,
} from ".";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

setupMockApi();

const BOOK = SEED.documents.cellBiology;

function renderWithApp(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      {ui}
      <Toaster />
    </QueryClientProvider>,
  );
}

const onGoTo = vi.fn();
function Panel() {
  const [state, setState] = useState<PanelState>({
    tab: "highlights",
    activeId: null,
    editingId: null,
  });
  return <AnnotationPanel documentId={BOOK} state={state} onChange={setState} onGoTo={onGoTo} />;
}

describe("highlights in the panel", () => {
  it("lists each with its colour in words, page, text and note", async () => {
    renderWithApp(<Panel />);
    expect(await screen.findByText(/Yellow, page 2/)).toBeVisible();
    expect(screen.getByText(/Green, page 3/)).toBeVisible();
    expect(screen.getByText("Exam question")).toBeVisible();
  });

  it("goes to the spot on the page", async () => {
    renderWithApp(<Panel />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Go to the yellow highlight on page 2" }),
    );
    expect(onGoTo).toHaveBeenCalledWith(2, expect.any(Number));
  });

  it("changes the colour and the note, and removes an emptied note", async () => {
    const user = userEvent.setup();
    renderWithApp(<Panel />);
    await user.click(
      await screen.findByRole("button", { name: "Edit the yellow highlight on page 2" }),
    );
    await user.click(screen.getByRole("button", { name: "Pink" }));
    await user.clear(screen.getByLabelText("Note on this highlight"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Pink, page 2/)).toBeVisible();
    expect(screen.queryByText("Exam question")).toBeNull();
  });

  it("keeps what was typed when saving fails", async () => {
    const user = userEvent.setup();
    renderWithApp(<Panel />);
    await user.click(
      await screen.findByRole("button", { name: "Edit the green highlight on page 3" }),
    );
    await user.type(screen.getByLabelText("Note on this highlight"), "Remember this");
    failNext({ status: 500, code: "internal_error", path: "/highlights/" });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    expect(screen.getByLabelText("Note on this highlight")).toHaveValue("Remember this");
  });

  it("asks before deleting", async () => {
    const user = userEvent.setup();
    renderWithApp(<Panel />);
    await user.click(
      await screen.findByRole("button", { name: "Delete the green highlight on page 3" }),
    );
    const dialog = screen.getByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete highlight" }));
    await waitFor(() => expect(screen.queryByText(/Green, page 3/)).toBeNull());
  });
});

describe("bookmarks", () => {
  it("lists them, goes to one and removes it", async () => {
    const user = userEvent.setup();
    renderWithApp(<Panel />);
    await user.click(screen.getByRole("tab", { name: "Bookmarks" }));
    await user.click(await screen.findByRole("button", { name: "Go to the bookmark on page 2" }));
    expect(onGoTo).toHaveBeenCalledWith(2);
    await user.click(screen.getByRole("button", { name: "Remove the bookmark on page 2" }));
    expect(await screen.findByRole("heading", { name: "No bookmarks yet" })).toBeVisible();
  });

  it("toggles the page on screen", async () => {
    const user = userEvent.setup();
    renderWithApp(<BookmarkButton documentId={BOOK} page={3} />);
    const button = screen.getByRole("button", { name: "Bookmark" });
    await waitFor(() => expect(button).toBeEnabled());
    expect(button).toHaveAttribute("aria-pressed", "false");
    await user.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "true"));
    await user.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "false"));
  });
});

describe("notes", () => {
  it("shows library notes and book notes, with a way to the book", async () => {
    renderWithApp(<NotesView />);
    expect(await screen.findByText("Exam on Friday")).toBeVisible();
    expect(await screen.findByRole("link", { name: "Cell Biology Notes" })).toHaveAttribute(
      "href",
      `/documents/${BOOK}`,
    );
  });

  it("writes, edits and deletes a note, and refuses an empty one", async () => {
    const user = userEvent.setup();
    renderWithApp(<NotesView />);
    await user.click(screen.getByRole("button", { name: "New note" }));
    await user.click(screen.getByRole("button", { name: "Save note" }));
    expect(await screen.findByText("Write something first.")).toBeVisible();

    await user.type(screen.getByLabelText("Title (optional)"), "Library day");
    await user.type(screen.getByLabelText("Note"), "Return the atlas");
    await user.click(screen.getByRole("button", { name: "Save note" }));
    expect(await screen.findByText("Return the atlas")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Edit note: Library day" }));
    await user.clear(screen.getByLabelText("Note"));
    await user.type(screen.getByLabelText("Note"), "Return both books");
    await user.click(screen.getByRole("button", { name: "Save note" }));
    expect(await screen.findByText("Return both books")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Delete note: Library day" }));
    await user.click(screen.getByRole("button", { name: "Delete note" }));
    await waitFor(() => expect(screen.queryByText("Return both books")).toBeNull());
  });

  it("shows a friendly error with a way to try again", async () => {
    failNext({ status: 500, code: "internal_error", path: "/notes" });
    renderWithApp(<NotesView />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeVisible();
  });
});

describe("highlightAt", () => {
  const mark = (id: string, page: number, created_at: string): Highlight => ({
    id,
    document_id: BOOK,
    page,
    rects: [{ x: 0.1, y: 0.1, w: 0.3, h: 0.05 }],
    color: "yellow",
    text_excerpt: null,
    note: null,
    created_at,
    updated_at: created_at,
  });
  const marks = [mark("new", 1, "2026-02-01T00:00:00Z"), mark("old", 1, "2026-01-01T00:00:00Z")];

  it("finds the newest highlight under the point, on that page only", () => {
    expect(highlightAt(marks, 1, 0.2, 0.12)?.id).toBe("new");
    expect(highlightAt(marks, 1, 0.9, 0.9)).toBeUndefined();
    expect(highlightAt(marks, 2, 0.2, 0.12)).toBeUndefined();
  });
});

describe("marks while the panel changes and the server is slow or failing", () => {
  it("keeps half-typed notes when the reader looks at another tab", async () => {
    const user = userEvent.setup();
    renderWithApp(
      <KeepDrafts>
        <Panel />
      </KeepDrafts>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Edit the green highlight on page 3" }),
    );
    await user.type(screen.getByLabelText("Note on this highlight"), "Half a thought");
    await user.click(screen.getByRole("tab", { name: "Notes" }));
    await user.click(screen.getByRole("button", { name: "New note" }));
    await user.type(screen.getByLabelText("Note"), "Another half");
    await user.click(screen.getByRole("tab", { name: "Highlights" }));
    expect(screen.getByLabelText("Note on this highlight")).toHaveValue("Half a thought");
    await user.click(screen.getByRole("tab", { name: "Notes" }));
    expect(screen.getByLabelText("Note")).toHaveValue("Another half");

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "New note" }));
    expect(screen.getByLabelText("Note")).toHaveValue("");
  });

  it("shows a bookmark at once, and takes it back if saving fails", async () => {
    controls.latencyMs = [200, 200];
    renderWithApp(<BookmarkButton documentId={BOOK} page={3} />);
    const button = screen.getByRole("button", { name: "Bookmark" });
    await waitFor(() => expect(button).toBeEnabled());
    failNext({ status: 500, code: "internal_error", path: "/bookmarks" });
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "false"));
  });

  it("keeps the notes on screen when a later page cannot be read", async () => {
    const user = userEvent.setup();
    renderWithApp(<NotesView />);
    expect(await screen.findByText("Exam on Friday")).toBeVisible();
    failNext({ status: 500, code: "internal_error", path: "/notes" });
    await user.click(screen.getByRole("button", { name: "New note" }));
    await user.type(screen.getByLabelText("Note"), "Saved while the list is failing");
    await user.click(screen.getByRole("button", { name: "Save note" }));
    expect(screen.getByText("Exam on Friday")).toBeVisible();
  });
});
