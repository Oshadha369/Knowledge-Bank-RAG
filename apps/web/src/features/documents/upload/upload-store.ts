import { create } from "zustand";

export type UploadStatus = "waiting" | "uploading" | "finishing" | "done" | "failed" | "rejected";

export interface UploadItem {
  id: string;
  fileName: string;
  size: number;
  shelfId: string;
  status: UploadStatus;
  /** 0 to 100 while uploading. */
  progress: number;
  /** Why a file was not added, in plain words. */
  message: string | null;
  /** Set once the library has a record of the book. */
  documentId: string | null;
}

interface UploadState {
  items: UploadItem[];
  add: (items: UploadItem[]) => void;
  update: (id: string, patch: Partial<UploadItem>) => void;
  remove: (id: string) => void;
  clearFinished: (shelfId: string) => void;
}

/** What is being added right now. It lives outside any screen, so uploads carry on when a window closes. */
export const useUploads = create<UploadState>()((set) => ({
  items: [],
  add: (items) => set((state) => ({ items: [...state.items, ...items] })),
  update: (id, patch) =>
    set((state) => ({
      items: state.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    })),
  remove: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
  clearFinished: (shelfId) =>
    set((state) => ({
      items: state.items.filter(
        (item) =>
          item.shelfId !== shelfId ||
          item.status === "waiting" ||
          item.status === "uploading" ||
          item.status === "finishing",
      ),
    })),
}));

/** The upload that is sending a given book, if any. */
export function useUploadFor(documentId: string): UploadItem | undefined {
  return useUploads((state) => state.items.find((item) => item.documentId === documentId));
}
