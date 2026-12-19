import { formatBytes } from "@/lib/format";

/** The kinds of file the library can read, by ending (FR-020). */
const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  md: "text/markdown",
};

/** For the file picker's `accept`. */
export const ACCEPT = Object.keys(MIME_BY_EXTENSION)
  .map((extension) => `.${extension}`)
  .join(",");

export const SUPPORTED_KINDS = "PDF, Word, Excel, PowerPoint, text or Markdown";

export interface UploadLimits {
  maxFileBytes: number;
  /** Storage still free for this person, in bytes. */
  remainingBytes: number;
}

export type FileCheck = { ok: true; mimeType: string } | { ok: false; message: string };

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** Checks one file before anything is sent, so a bad file is explained at once. */
export function checkFile(file: { name: string; size: number }, limits: UploadLimits): FileCheck {
  const mimeType = MIME_BY_EXTENSION[extensionOf(file.name)];
  if (!mimeType) {
    return {
      ok: false,
      message: `"${file.name}" isn't a kind of file we can read. Use ${SUPPORTED_KINDS}.`,
    };
  }
  if (file.size === 0) {
    return { ok: false, message: `"${file.name}" is empty, so there is nothing to add.` };
  }
  if (file.size > limits.maxFileBytes) {
    return {
      ok: false,
      message: `"${file.name}" is too big (${formatBytes(file.size)}). Each book can be up to ${formatBytes(limits.maxFileBytes)}.`,
    };
  }
  if (file.size > limits.remainingBytes) {
    return {
      ok: false,
      message: `There isn't enough storage left for "${file.name}". Delete a book you no longer need, then try again.`,
    };
  }
  return { ok: true, mimeType };
}
