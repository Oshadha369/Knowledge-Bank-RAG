/**
 * Sending the file failed on the way. `reason` tells the two cases apart so people get the right
 * advice: "network" (the request never completed) or "refused" (storage answered with an error).
 */
export class UploadInterruptedError extends Error {
  readonly reason: "network" | "refused";

  constructor(reason: "network" | "refused" = "network") {
    super("The upload was interrupted.");
    this.name = "UploadInterruptedError";
    this.reason = reason;
  }
}

/**
 * Sends a file to its signed address. XMLHttpRequest is used because `fetch` cannot report how much
 * of an upload has been sent.
 */
export function putFile(options: {
  url: string;
  headers: Record<string, string>;
  file: Blob;
  onProgress: (percent: number) => void;
  signal: AbortSignal;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", options.url);
    for (const [name, value] of Object.entries(options.headers))
      request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new UploadInterruptedError("refused"));
    };
    request.onerror = () => reject(new UploadInterruptedError("network"));
    request.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    if (options.signal.aborted) {
      reject(new DOMException("Upload cancelled", "AbortError"));
      return;
    }
    options.signal.addEventListener("abort", () => request.abort(), { once: true });
    request.send(options.file);
  });
}
