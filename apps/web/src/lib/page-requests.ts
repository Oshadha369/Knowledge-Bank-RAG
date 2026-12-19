import { create } from "zustand";

interface PageRequests {
  documentId: string | null;
  /** Goes up with every request, so asking for the same page twice shows it twice. */
  count: number;
  request: (documentId: string) => void;
}

/**
 * Asks an open book to go to its `?page=` again. A link to the address already showing changes
 * nothing by itself, for example a source selected after the reader has scrolled away from it.
 */
export const usePageRequests = create<PageRequests>()((set) => ({
  documentId: null,
  count: 0,
  request: (documentId) => set((state) => ({ documentId, count: state.count + 1 })),
}));
