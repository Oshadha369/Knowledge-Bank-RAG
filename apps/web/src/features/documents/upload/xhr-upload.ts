/** Sending the file failed on the way (network, or storage said no). */
export class UploadInterruptedError extends Error {
  constructor() {
    super("The upload was interrupted.");
    this.name = "UploadInterruptedError";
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
      else reject(new UploadInterruptedError());
    };
    request.onerror = () => reject(new UploadInterruptedError());
    request.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    if (options.signal.aborted) {
      reject(new DOMException("Upload cancelled", "AbortError"));
      return;
    }
    options.signal.addEventListener("abort", () => request.abort(), { once: true });
    request.send(options.file);
  });
}
