import { afterEach, describe, expect, it, vi } from "vitest";
import { putFile } from "./xhr-upload";

class FakeRequest {
  static last: FakeRequest;
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  headers: Record<string, string> = {};
  opened: [string, string] | null = null;
  sent: Blob | null = null;
  constructor() {
    FakeRequest.last = this;
  }
  open(method: string, url: string) {
    this.opened = [method, url];
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: Blob) {
    this.sent = body;
  }
  abort() {
    this.onabort?.();
  }
}

afterEach(() => vi.unstubAllGlobals());

function start(signal = new AbortController().signal) {
  vi.stubGlobal("XMLHttpRequest", FakeRequest);
  const progress: number[] = [];
  const promise = putFile({
    url: "https://storage.example/put",
    headers: { "Content-Type": "application/pdf" },
    file: new Blob(["x"]),
    onProgress: (value) => progress.push(value),
    signal,
  });
  return { promise, progress, request: FakeRequest.last };
}

describe("putFile", () => {
  it("sends the file to the given address with the given headers", async () => {
    const { promise, request } = start();
    expect(request.opened).toEqual(["PUT", "https://storage.example/put"]);
    expect(request.headers).toEqual({ "Content-Type": "application/pdf" });
    request.status = 200;
    request.onload?.();
    await expect(promise).resolves.toBeUndefined();
  });

  it("reports how much has been sent, never reaching 100 before the server answers", async () => {
    const { promise, progress, request } = start();
    request.upload.onprogress?.({
      lengthComputable: true,
      loaded: 25,
      total: 100,
    } as ProgressEvent);
    request.upload.onprogress?.({
      lengthComputable: true,
      loaded: 100,
      total: 100,
    } as ProgressEvent);
    request.upload.onprogress?.({ lengthComputable: false, loaded: 5, total: 0 } as ProgressEvent);
    expect(progress).toEqual([25, 99]);
    request.status = 200;
    request.onload?.();
    await promise;
  });

  it("fails when storage refuses or the network drops", async () => {
    const refused = start();
    refused.request.status = 403;
    refused.request.onload?.();
    await expect(refused.promise).rejects.toMatchObject({
      name: "UploadInterruptedError",
      reason: "refused",
    });

    const dropped = start();
    dropped.request.onerror?.();
    await expect(dropped.promise).rejects.toMatchObject({
      name: "UploadInterruptedError",
      reason: "network",
    });
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    const { promise } = start(controller.signal);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });
});
