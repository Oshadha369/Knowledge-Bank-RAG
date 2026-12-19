import { waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, unwrap } from "@/lib/api/client";
import { useSession } from "@/lib/auth/session-store";
import { controls } from "@/mocks/controls";
import { SEED } from "@/mocks/db/seed";
import { server } from "@/mocks/server";
import { setupMockApi } from "@/mocks/test-utils";
import {
  addFiles,
  cancelUpload,
  friendlyUploadMessage,
  resetUploads,
  retryUpload,
} from "./uploader";
import { UploadInterruptedError } from "./xhr-upload";
import { useUploads } from "./upload-store";

setupMockApi();

const MB = 1024 * 1024;
const limits = { maxFileBytes: 50 * MB, remainingBytes: 500 * MB };
const shelf = SEED.shelves.biology;
const file = (name: string, size = 1000) => new File([new Uint8Array(size).fill(65)], name);
const items = () => useUploads.getState().items;
const byName = (name: string) => items().find((item) => item.fileName === name);

beforeEach(() => resetUploads());
afterEach(() => resetUploads());

describe("upload failure wording", () => {
  it("tells a refused upload from a dropped connection and from being offline", () => {
    expect(friendlyUploadMessage(new UploadInterruptedError("refused"))).toMatch(
      /did not accept this book/,
    );
    expect(friendlyUploadMessage(new UploadInterruptedError("network"))).toMatch(/interrupted/);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(friendlyUploadMessage(new UploadInterruptedError("network"))).toMatch(/offline/);
    vi.restoreAllMocks();
  });
});

describe("adding files", () => {
  it("uploads a PDF and the library then has the book, being read", async () => {
    const onChange = vi.fn();
    addFiles(shelf, [file("fresh.pdf")], limits, onChange);
    await waitFor(() => expect(byName("fresh.pdf")?.status).toBe("done"));
    expect(onChange).toHaveBeenCalled();
    const page = await unwrap(
      apiClient.GET("/shelves/{shelf_id}/documents", {
        params: { path: { shelf_id: shelf }, query: { q: "fresh" } },
      }),
    );
    expect(page.items).toHaveLength(1);
    expect(["processing", "ready"]).toContain(page.items[0]?.status);
  });

  it("sets aside a bad file with its reason and still adds the good ones", async () => {
    addFiles(
      shelf,
      [file("photo.png"), file("good.pdf"), file("huge.pdf", 51 * MB)],
      limits,
      () => {},
    );
    expect(byName("photo.png")).toMatchObject({ status: "rejected" });
    expect(byName("photo.png")?.message).toMatch(/PDF, Word/);
    expect(byName("huge.pdf")).toMatchObject({ status: "rejected" });
    await waitFor(() => expect(byName("good.pdf")?.status).toBe("done"));
  });

  it("counts storage across the whole batch", async () => {
    addFiles(
      shelf,
      [file("one.pdf", 600), file("two.pdf", 600)],
      { maxFileBytes: MB, remainingBytes: 1000 },
      () => {},
    );
    expect(byName("one.pdf")?.status).not.toBe("rejected");
    expect(byName("two.pdf")).toMatchObject({ status: "rejected" });
    expect(byName("two.pdf")?.message).toMatch(/enough storage/);
    await waitFor(() => expect(byName("one.pdf")?.status).toBe("done"));
  });

  it("reports a refusal from the server in plain words, and leaves no half-made book", async () => {
    server.use(
      http.post("*/documents/upload-url", () =>
        HttpResponse.json(
          { error: { code: "quota_exceeded", message: "technical", request_id: "r" } },
          { status: 403 },
        ),
      ),
    );
    addFiles(shelf, [file("late.pdf")], limits, () => {});
    await waitFor(() => expect(byName("late.pdf")?.status).toBe("failed"));
    expect(byName("late.pdf")?.message).toMatch(/enough storage/);
    expect(byName("late.pdf")?.message).not.toMatch(/technical/);
  });

  it("fails one file without stopping the others, then retries it", async () => {
    let first = true;
    server.use(
      http.put("*/mock-storage/:id", () => {
        if (first) {
          first = false;
          return HttpResponse.error();
        }
        return undefined;
      }),
    );
    addFiles(shelf, [file("flaky.pdf"), file("steady.pdf")], limits, () => {});
    await waitFor(() => expect(byName("flaky.pdf")?.status).toBe("failed"));
    expect(byName("flaky.pdf")?.message).toMatch(/interrupted/);
    await waitFor(() => expect(byName("steady.pdf")?.status).toBe("done"));

    const page = await unwrap(
      apiClient.GET("/shelves/{shelf_id}/documents", {
        params: { path: { shelf_id: shelf }, query: { q: "flaky" } },
      }),
    );
    expect(page.items).toHaveLength(0);

    const id = byName("flaky.pdf")?.id;
    if (!id) throw new Error("no item");
    retryUpload(id);
    await waitFor(() => expect(byName("flaky.pdf")?.status).toBe("done"));
  });

  it("cancels a waiting file", async () => {
    const files = ["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf"].map((name) => file(name));
    addFiles(shelf, files, limits, () => {});
    const last = byName("e.pdf");
    expect(last?.status).toBe("waiting");
    cancelUpload(last?.id ?? "");
    expect(byName("e.pdf")).toBeUndefined();
    await waitFor(() => expect(byName("a.pdf")?.status).toBe("done"));
  });

  it("uploads at most three at a time", async () => {
    addFiles(
      shelf,
      ["a", "b", "c", "d"].map((n) => file(`${n}.pdf`)),
      limits,
      () => {},
    );
    expect(items().filter((item) => item.status === "uploading")).toHaveLength(3);
    expect(items().filter((item) => item.status === "waiting")).toHaveLength(1);
    await waitFor(() => expect(items().every((item) => item.status === "done")).toBe(true));
  });
});

describe("when the person signs out", () => {
  const reader = { userId: "a", email: "a@example.com", displayName: null, token: "token-a" };
  const other = { userId: "b", email: "b@example.com", displayName: null, token: "token-b" };

  /** Starts four uploads (one must wait), signs out mid-way, and records what is sent afterwards. */
  async function signOutDuringUploads(leave: () => void) {
    useSession.getState().setSession(reader);
    controls.latencyMs = [100, 100];
    addFiles(
      shelf,
      [1, 2, 3, 4].map((n) => file(`private-${n}.pdf`)),
      limits,
      () => {},
    );
    await waitFor(() => expect(items().filter((item) => item.documentId)).toHaveLength(3));
    const sent: string[] = [];
    server.events.on("request:start", ({ request }) =>
      sent.push(request.method + " " + request.url),
    );
    leave();
    await new Promise((resolve) => setTimeout(resolve, 500));
    server.events.removeAllListeners("request:start");
    return sent;
  }

  it.each([
    ["by choice", () => useSession.getState().leave()],
    ["because the session ended", () => useSession.getState().expire()],
    ["and another person signs in", () => useSession.getState().setSession(other)],
  ])("forgets the upload list and sends nothing more, %s", async (_name, leave) => {
    const sent = await signOutDuringUploads(leave);
    expect(items()).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("does not turn a chosen sign-out into an ended session", async () => {
    await signOutDuringUploads(() => useSession.getState().leave());
    expect(useSession.getState().status).toBe("left");
  });

  it("still uploads for the next person", async () => {
    await signOutDuringUploads(() => useSession.getState().leave());
    useSession.getState().setSession(other);
    controls.latencyMs = [0, 0];
    addFiles(shelf, [file("theirs.pdf")], limits, () => {});
    await waitFor(() => expect(byName("theirs.pdf")?.status).toBe("done"));
  });
});
