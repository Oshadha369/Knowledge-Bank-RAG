import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { SEED } from "@/mocks/db/seed";
import { setupMockApi } from "@/mocks/test-utils";
import { LibraryView, ShelfNav, ShelfView } from ".";

const push = vi.fn();
let pathname = "/library";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => pathname,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

setupMockApi();

function renderWithApp(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      {ui}
      <Toaster />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  push.mockClear();
  pathname = "/library";
});

async function shelfCard(name: string) {
  const link = await screen.findByRole("link", { name: new RegExp(name) });
  const card = link.closest("li");
  if (!card) throw new Error("no card");
  return card;
}

describe("library", () => {
  it("shows every shelf with its number of books", async () => {
    renderWithApp(<LibraryView />);
    const biology = await shelfCard("Biology");
    expect(within(biology).getByText("2 books")).toBeInTheDocument();
    const skills = await shelfCard("Study Skills");
    expect(within(skills).getByText("1 book")).toBeInTheDocument();
  });

  it("creates a shelf and opens it", async () => {
    const user = userEvent.setup();
    renderWithApp(<LibraryView />);
    await shelfCard("Biology");
    await user.click(screen.getByRole("button", { name: "New shelf" }));
    await user.type(screen.getByLabelText("Shelf name"), "Chemistry");
    await user.click(screen.getByRole("radio", { name: /Purple/ }));
    await user.click(screen.getByRole("button", { name: "Create shelf" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/shelves\//)));
    expect(await shelfCard("Chemistry")).toBeInTheDocument();
  });

  it("asks for a name before creating", async () => {
    const user = userEvent.setup();
    renderWithApp(<LibraryView />);
    await shelfCard("Biology");
    await user.click(screen.getByRole("button", { name: "New shelf" }));
    await user.click(screen.getByRole("button", { name: "Create shelf" }));
    expect(await screen.findByText("Give your shelf a name.")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("explains a duplicate name beside the field and keeps what was typed", async () => {
    const user = userEvent.setup();
    renderWithApp(<LibraryView />);
    await shelfCard("Biology");
    await user.click(screen.getByRole("button", { name: "New shelf" }));
    await user.type(screen.getByLabelText("Shelf name"), "biology");
    await user.click(screen.getByRole("button", { name: "Create shelf" }));
    expect(await screen.findByText(/already have a shelf/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Shelf name")).toHaveValue("biology");
    expect(screen.getByLabelText("Shelf name")).toHaveAccessibleDescription(
      /already have a shelf/i,
    );
  });

  it("renames a shelf", async () => {
    const user = userEvent.setup();
    renderWithApp(<LibraryView />);
    const card = await shelfCard("Economics");
    await user.click(within(card).getByRole("button", { name: /Options for Economics/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Change name or look/ }));
    const field = screen.getByLabelText("Shelf name");
    await user.clear(field);
    await user.type(field, "Money");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await shelfCard("Money")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Economics/ })).not.toBeInTheDocument();
  });

  it("moves a shelf down", async () => {
    const user = userEvent.setup();
    renderWithApp(<LibraryView />);
    const card = await shelfCard("Biology");
    await user.click(within(card).getByRole("button", { name: /Options for Biology/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Move down" }));
    await waitFor(() => {
      const order = screen.getAllByRole("link").map((link) => link.textContent);
      expect(order[0]).toMatch(/Economics/);
      expect(order[1]).toMatch(/Biology/);
    });
  });

  it("cannot move the first shelf up", async () => {
    const user = userEvent.setup();
    renderWithApp(<LibraryView />);
    const card = await shelfCard("Biology");
    await user.click(within(card).getByRole("button", { name: /Options for Biology/ }));
    expect(await screen.findByRole("menuitem", { name: "Move up" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("says how many books go with a deleted shelf, and only deletes after confirming", async () => {
    const user = userEvent.setup();
    renderWithApp(<LibraryView />);
    const card = await shelfCard("History");
    await user.click(within(card).getByRole("button", { name: /Options for History/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Delete shelf/ }));
    const dialog = await screen.findByRole("alertdialog", { name: /Delete "History"\?/ });
    expect(dialog).toHaveTextContent("2 books");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("link", { name: /History/ })).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: /Options for History/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Delete shelf/ }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete shelf" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: /History/ })).not.toBeInTheDocument(),
    );
  });
});

describe("sidebar", () => {
  it("does not scroll while it has no links for the keyboard to reach", async () => {
    renderWithApp(<ShelfNav />);
    const loading = screen.getByRole("status", { name: "Loading your shelves" });
    expect(loading.parentElement).not.toHaveClass("overflow-y-auto");
    const link = await screen.findByRole("link", { name: /Biology/ });
    expect(link.closest("div")).toHaveClass("overflow-y-auto");
  });

  it("marks the shelf you are on", async () => {
    pathname = `/shelves/${SEED.shelves.economics}`;
    renderWithApp(<ShelfNav />);
    const current = await screen.findByRole("link", { current: "page" });
    expect(current).toHaveTextContent("Economics");
    expect(screen.getAllByRole("link", { current: "page" })).toHaveLength(1);
  });

  it("marks All shelves on the library page", async () => {
    renderWithApp(<ShelfNav />);
    expect(
      await screen.findByRole("link", { name: "All shelves", current: "page" }),
    ).toBeInTheDocument();
  });
});

describe("one shelf", () => {
  it("shows a friendly message for a shelf that does not exist", async () => {
    renderWithApp(<ShelfView shelfId="00000000-0000-4000-8000-00000000ffff" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't find that shelf/i);
    expect(screen.getByRole("link", { name: "Back to your library" })).toHaveAttribute(
      "href",
      "/library",
    );
  });
});
