import type { Page } from "@playwright/test";
import { expect, signedIn, test } from "./support";

// These tests talk to the mock API from inside the
// page, exactly as the app will. They prove the service worker, IndexedDB and streaming work in a
// production build.

async function openApp(page: Page) {
  await signedIn(page);
  await page.goto("/");
  // The app only renders once the mock API is running.
  await expect(page.getByRole("heading", { level: 1, name: "Your library" })).toBeVisible();
}

function getJson<T>(page: Page, path: string): Promise<T> {
  return page.evaluate(async (url) => (await fetch(url)).json(), `/api/v1${path}`) as Promise<T>;
}

test("the mock API answers with the sample library", async ({ page }) => {
  await openApp(page);
  const shelves = await getJson<{ items: { name: string }[] }>(page, "/shelves");
  expect(shelves.items.map((s) => s.name)).toEqual([
    "Biology",
    "Economics",
    "History",
    "Study Skills",
  ]);
});

test("changes survive a reload, and reset brings the samples back", async ({ page }) => {
  await openApp(page);
  const created = await page.evaluate(async () => {
    const response = await fetch("/api/v1/shelves", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Chemistry" }),
    });
    return response.status;
  });
  expect(created).toBe(201);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const afterReload = await getJson<{ items: { name: string }[] }>(page, "/shelves");
  expect(afterReload.items.map((s) => s.name)).toContain("Chemistry");

  // Resetting reloads the page; reading before that has happened would fail or read the old data.
  await Promise.all([
    page.waitForEvent("load"),
    page.evaluate(() => void window.__kbMock?.reset()),
  ]);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const afterReset = await getJson<{ items: { name: string }[] }>(page, "/shelves");
  expect(afterReset.items.map((s) => s.name)).not.toContain("Chemistry");
});

test("an answer streams in pieces and ends with done", async ({ page }) => {
  await openApp(page);
  const result = await page.evaluate(async () => {
    const chats = (await (await fetch("/api/v1/chats")).json()) as { items: { id: string }[] };
    const chatId = chats.items[0]?.id;
    if (!chatId) throw new Error("no chat");
    const response = await fetch(`/api/v1/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ content: "What is osmosis?", mentioned_document_ids: [] }),
    });
    if (!response.body) throw new Error("no body");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let reads = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      reads += 1;
      text += decoder.decode(value, { stream: true });
    }
    return { type: response.headers.get("Content-Type"), reads, text };
  });
  expect(result.type).toContain("text/event-stream");
  expect(result.reads).toBeGreaterThan(3); // arrived in pieces, not as one block
  expect(result.text).toContain("event: start");
  expect(result.text).toContain("event: citation");
  expect(result.text.trimEnd().endsWith("}")).toBe(true);
  expect(result.text).toContain("event: done");
});

test("a document opens as a real PDF", async ({ page }) => {
  await openApp(page);
  const header = await page.evaluate(async () => {
    const docs = (await (
      await fetch("/api/v1/search?status=ready&q=Cell%20Biology%20Notes")
    ).json()) as {
      items: { id: string }[];
    };
    const id = docs.items[0]?.id;
    if (!id) throw new Error("no document");
    const link = (await (await fetch(`/api/v1/documents/${id}/view-url`)).json()) as {
      url: string;
    };
    const response = await fetch(link.url);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      type: response.headers.get("Content-Type"),
      magic: new TextDecoder().decode(bytes.slice(0, 5)),
    };
  });
  expect(header).toEqual({ type: "application/pdf", magic: "%PDF-" });
});

test("an upload goes through the mock storage and becomes ready", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => window.__kbMock?.setProcessingTime(300));
  const status = await page.evaluate(async () => {
    const shelves = (await (await fetch("/api/v1/shelves")).json()) as { items: { id: string }[] };
    const shelfId = shelves.items[0]?.id;
    if (!shelfId) throw new Error("no shelf");
    const file = new Blob(["%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF"], {
      type: "application/pdf",
    });
    const ticket = (await (
      await fetch("/api/v1/documents/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shelf_id: shelfId,
          filename: "e2e.pdf",
          mime_type: "application/pdf",
          size_bytes: file.size,
        }),
      })
    ).json()) as { document: { id: string }; upload: { url: string } };
    await fetch(ticket.upload.url, {
      method: "PUT",
      body: file,
      headers: { "Content-Type": "application/pdf" },
    });
    await fetch(`/api/v1/documents/${ticket.document.id}/complete`, { method: "POST" });
    await new Promise((resolve) => setTimeout(resolve, 600));
    const document = (await (await fetch(`/api/v1/documents/${ticket.document.id}`)).json()) as {
      status: string;
    };
    return document.status;
  });
  expect(status).toBe("ready");
});
