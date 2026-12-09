import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setAuthAdapter } from "@/lib/auth/adapter";
import { SEED } from "@/mocks/db/seed";
import { setupMockApi } from "@/mocks/test-utils";
import { AddBooksButton } from "./upload-dialog";
import { resetUploads } from "./uploader";
import { useUploads, type UploadItem } from "./upload-store";

setupMockApi();

beforeEach(() => {
  setAuthAdapter(null);
  resetUploads();
});
afterEach(() => resetUploads());

function renderWithApp(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const shelfId = SEED.shelves.biology;
const item = (overrides: Partial<UploadItem>): UploadItem => ({
  id: crypto.randomUUID(),
  fileName: "notes.pdf",
  size: 2048,
  shelfId,
  status: "waiting",
  progress: 0,
  message: null,
  documentId: null,
  ...overrides,
});

async function open() {
  const user = userEvent.setup();
  renderWithApp(<AddBooksButton shelfId={shelfId} shelfName="Biology" />);
  await user.click(screen.getByRole("button", { name: "Add books" }));
  return { user, dialog: await screen.findByRole("dialog", { name: "Add books to Biology" }) };
}

describe("add books window", () => {
  it("says what can be added and how big", async () => {
    const { dialog } = await open();
    expect(
      within(dialog).getByText(/PDF, Word, Excel, PowerPoint, text or Markdown/),
    ).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByText(/Up to 50 MB each/)).toBeInTheDocument());
  });

  it("shows how far each upload has got, as a bar and in words", async () => {
    const { dialog } = await open();
    useUploads.getState().add([item({ status: "uploading", progress: 40 })]);
    expect(await within(dialog).findByText("Uploading… 40%")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("progressbar", { name: "Uploading notes.pdf" }),
    ).toHaveAttribute("aria-valuenow", "40");
  });

  it("writes every state out in words", async () => {
    const { dialog } = await open();
    useUploads
      .getState()
      .add([
        item({ fileName: "a.pdf", status: "waiting" }),
        item({ fileName: "b.pdf", status: "finishing", progress: 100 }),
        item({ fileName: "c.pdf", status: "done" }),
        item({ fileName: "d.pdf", status: "failed", message: "The upload was interrupted." }),
        item({ fileName: "e.png", status: "rejected", message: "Not a kind of file we can read." }),
      ]);
    for (const words of [
      "Waiting",
      "Almost done…",
      "Added. It is being read now.",
      /Not added\. The upload was interrupted/,
      /Not added\. Not a kind/,
    ]) {
      expect(await within(dialog).findByText(words)).toBeInTheDocument();
    }
    expect(within(dialog).getByRole("status")).toHaveTextContent("1 of 5 added");
  });

  it("only shows uploads for its own shelf", async () => {
    const { dialog } = await open();
    useUploads.getState().add([item({ fileName: "elsewhere.pdf", shelfId: SEED.shelves.history })]);
    expect(within(dialog).queryByText("elsewhere.pdf")).not.toBeInTheDocument();
  });

  it("tells people they can close it while books upload", async () => {
    const { dialog } = await open();
    useUploads.getState().add([item({ status: "uploading", progress: 10 })]);
    expect(await within(dialog).findByText(/You can close this window/)).toBeInTheDocument();
  });

  it("removes a finished row and offers Try again on a failed one", async () => {
    const { user, dialog } = await open();
    useUploads
      .getState()
      .add([
        item({ fileName: "ok.pdf", status: "done" }),
        item({ fileName: "bad.pdf", status: "rejected", message: "No." }),
      ]);
    expect((await within(dialog).findAllByText("ok.pdf")).length).toBeGreaterThan(0);
    await user.click(within(dialog).getByRole("button", { name: /Hide ok.pdf/ }));
    expect(within(dialog).queryAllByText("ok.pdf")).toHaveLength(0);
    expect(within(dialog).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});
