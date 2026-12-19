import { ApiError, apiClient, unwrap } from "@/lib/api/client";
import { friendlyMessage } from "@/lib/api/error-messages";
import { useSession } from "@/lib/auth/session-store";
import { checkFile, type UploadLimits } from "./validate-file";
import { useUploads, type UploadItem } from "./upload-store";
import { UploadInterruptedError, putFile } from "./xhr-upload";

const CONCURRENCY = 3;

interface Job {
  file: File;
  mimeType: string;
  controller: AbortController;
  onChange: () => void;
}

const jobs = new Map<string, Job>();
let running = 0;

function say(id: string, patch: Partial<UploadItem>): void {
  useUploads.getState().update(id, patch);
}

/** Upload failures get their own wording: "quota" here always means storage. */
export function friendlyUploadMessage(error: unknown): string {
  if (error instanceof UploadInterruptedError) {
    if (error.reason === "refused") {
      return "The storage service did not accept this book. Please try again in a moment.";
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return "You seem to be offline. Reconnect, then try again.";
    }
    return "The upload was interrupted. Check your connection and try again.";
  }
  if (error instanceof ApiError && error.code === "quota_exceeded") {
    return "There isn't enough storage left for this book. Delete a book you no longer need, then try again.";
  }
  return friendlyMessage(error);
}

async function forgetRecord(documentId: string | null): Promise<void> {
  if (!documentId) return;
  try {
    await unwrap(apiClient.DELETE("/documents/{id}", { params: { path: { id: documentId } } }));
  } catch {
    // Best effort: a leftover record is shown as an unfinished upload and can be deleted by hand.
  }
}

async function run(id: string, job: Job): Promise<void> {
  let documentId: string | null = null;
  // Checked after every wait: a cancelled file, or one whose owner has signed out, goes no further.
  const stopIfAborted = () => job.controller.signal.throwIfAborted();
  try {
    say(id, { status: "uploading", progress: 0, message: null });
    const item = useUploads.getState().items.find((candidate) => candidate.id === id);
    if (!item) return;
    const ticket = await unwrap(
      apiClient.POST("/documents/upload-url", {
        body: {
          shelf_id: item.shelfId,
          filename: job.file.name,
          mime_type: job.mimeType,
          size_bytes: job.file.size,
        },
      }),
    );
    documentId = ticket.document.id;
    stopIfAborted();
    say(id, { documentId });
    job.onChange();

    await putFile({
      url: ticket.upload.url,
      headers: ticket.upload.headers,
      file: job.file,
      signal: job.controller.signal,
      onProgress: (progress) => say(id, { progress }),
    });
    stopIfAborted();
    say(id, { status: "finishing", progress: 100 });
    await unwrap(
      apiClient.POST("/documents/{id}/complete", { params: { path: { id: documentId } } }),
    );
    if (jobs.get(id) !== job) return;
    say(id, { status: "done" });
    jobs.delete(id);
  } catch (error) {
    // Forgotten on sign-out: any request now would carry no sign-in, or the next person's.
    if (jobs.get(id) !== job) return;
    await forgetRecord(documentId);
    if (error instanceof DOMException && error.name === "AbortError") {
      useUploads.getState().remove(id);
      jobs.delete(id);
    } else {
      say(id, { status: "failed", message: friendlyUploadMessage(error), documentId: null });
    }
  }
  job.onChange();
}

function pump(): void {
  for (const [id, job] of jobs) {
    if (running >= CONCURRENCY) return;
    const item = useUploads.getState().items.find((candidate) => candidate.id === id);
    if (item?.status !== "waiting") continue;
    running += 1;
    say(id, { status: "uploading" });
    void run(id, job).finally(() => {
      running -= 1;
      pump();
    });
  }
}

/**
 * Adds files to a shelf. Each file is checked and sent on its own, so one bad file never stops the others.
 * `onChange` runs whenever the library's lists should be refreshed.
 */
export function addFiles(
  shelfId: string,
  files: readonly File[],
  limits: UploadLimits,
  onChange: () => void,
): void {
  let remaining = limits.remainingBytes;
  const items: UploadItem[] = [];
  for (const file of files) {
    const id = crypto.randomUUID();
    const check = checkFile(file, { maxFileBytes: limits.maxFileBytes, remainingBytes: remaining });
    const base = {
      id,
      fileName: file.name,
      size: file.size,
      shelfId,
      progress: 0,
      documentId: null,
    };
    if (check.ok) {
      remaining -= file.size;
      jobs.set(id, { file, mimeType: check.mimeType, controller: new AbortController(), onChange });
      items.push({ ...base, status: "waiting", message: null });
    } else {
      items.push({ ...base, status: "rejected", message: check.message });
    }
  }
  useUploads.getState().add(items);
  pump();
}

/** Stops a file that is waiting or being sent, and forgets it. */
export function cancelUpload(id: string): void {
  const job = jobs.get(id);
  const item = useUploads.getState().items.find((candidate) => candidate.id === id);
  if (!job || !item) {
    useUploads.getState().remove(id);
    return;
  }
  if (item.status === "waiting") {
    jobs.delete(id);
    useUploads.getState().remove(id);
    return;
  }
  job.controller.abort();
}

/** Tries a failed file again from the start. */
export function retryUpload(id: string): void {
  const job = jobs.get(id);
  if (!job) return;
  job.controller = new AbortController();
  say(id, { status: "waiting", progress: 0, message: null });
  pump();
}

export function dismissUpload(id: string): void {
  jobs.delete(id);
  useUploads.getState().remove(id);
}

/**
 * Stops every upload and forgets the list. Running uploads free their own places as they end, so
 * `running` is left alone.
 */
export function resetUploads(): void {
  for (const job of jobs.values()) job.controller.abort();
  jobs.clear();
  useUploads.setState({ items: [] });
}

// The list and the files belong to one person: they go when that person's session does.
useSession.subscribe((state, before) => {
  if (before.session && state.session?.userId !== before.session.userId) resetUploads();
});
