import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { setAuthAdapter } from "@/lib/auth/adapter";
import { useSession } from "@/lib/auth/session-store";
import { createMockAuthAdapter } from "@/mocks/auth/mock-adapter";
import { createMemoryAccountStorage, getAccounts, setAccountStorage } from "@/mocks/auth/accounts";
import { setupMockApi } from "@/mocks/test-utils";
import { AccountView } from ".";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  usePathname: () => "/account",
}));

setupMockApi();

beforeEach(async () => {
  replace.mockClear();
  localStorage.clear();
  setAccountStorage(createMemoryAccountStorage());
  const adapter = createMockAuthAdapter();
  setAuthAdapter(adapter);
  useSession
    .getState()
    .setSession(await adapter.signIn({ email: "reader@example.com", password: "reading-room-1" }));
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

describe("account", () => {
  it("shows the email, and storage and question use in words", async () => {
    renderWithApp(<AccountView />);
    expect(await screen.findByText("reader@example.com")).toBeInTheDocument();
    expect(screen.getByText(/of 1 GB/)).toBeInTheDocument();
    expect(screen.getByText(/Questions today/)).toBeInTheDocument();
    expect(screen.getByText(/sent to an AI service/i)).toBeInTheDocument();
  });

  it("saves a new name and refuses an empty one", async () => {
    const user = userEvent.setup();
    renderWithApp(<AccountView />);
    const field = await screen.findByLabelText("Your name");
    expect(field).toHaveValue("Sam Reader");
    await user.clear(field);
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(await screen.findByText("Tell us what to call you.")).toBeInTheDocument();
    await user.type(field, "Samira");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(await screen.findByText("Name saved")).toBeInTheDocument();
  });

  it("downloads the data as a file", async () => {
    const user = userEvent.setup();
    const created: Blob[] = [];
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      created.push(blob as Blob);
      return "blob:test";
    };
    URL.revokeObjectURL = () => {};
    renderWithApp(<AccountView />);
    await user.click(await screen.findByRole("button", { name: "Download my data" }));
    await waitFor(() => expect(created).toHaveLength(1));
    const [file] = created;
    if (!file) throw new Error("no file");
    const exported = JSON.parse(await file.text()) as { shelves: unknown[] };
    expect(exported.shelves.length).toBeGreaterThan(0);
  });

  it("deletes the account only after DELETE is typed, then signs out", async () => {
    const user = userEvent.setup();
    renderWithApp(<AccountView />);
    await user.click(await screen.findByRole("button", { name: "Delete my account" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete your account?" });
    const confirm = within(dialog).getByRole("button", { name: "Delete my account" });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Type DELETE/), "delete");
    expect(confirm).toBeDisabled();
    await user.clear(within(dialog).getByLabelText(/Type DELETE/));
    await user.type(within(dialog).getByLabelText(/Type DELETE/), "DELETE");
    await user.click(confirm);
    await waitFor(() => expect(useSession.getState().status).toBe("deleted"));
    expect((await getAccounts()).map((account) => account.email)).not.toContain(
      "reader@example.com",
    );
  });

  it("keeps the account when the person backs out", async () => {
    const user = userEvent.setup();
    renderWithApp(<AccountView />);
    await user.click(await screen.findByRole("button", { name: "Delete my account" }));
    await user.click(await screen.findByRole("button", { name: "Keep my account" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });
});
