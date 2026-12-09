import { create } from "zustand";
import { persist } from "zustand/middleware";

export type BookLayout = "grid" | "list";

interface BookViewState {
  /** How books are shown: cards or rows. Remembered between visits. */
  layout: BookLayout;
  setLayout: (layout: BookLayout) => void;
}

export const useBookView = create<BookViewState>()(
  persist((set) => ({ layout: "grid", setLayout: (layout) => set({ layout }) }), {
    name: "kb-book-view",
  }),
);
