import { create } from "zustand";
import { persist } from "zustand/middleware";

export const CHAT_MIN_PERCENT = 25;
export const CHAT_MAX_PERCENT = 70;
/** Half each, so a book and the assistant sit side by side (FR-040, FR-041). */
export const CHAT_DEFAULT_PERCENT = 50;

interface ChatUiState {
  /** Whether the assistant panel is showing. */
  open: boolean;
  /** Share of the width the panel takes beside the page, in percent. Remembered between visits. */
  splitPercent: number;
  setOpen: (open: boolean) => void;
  setSplitPercent: (percent: number) => void;
}

export function clampSplit(percent: number): number {
  if (!Number.isFinite(percent)) return CHAT_DEFAULT_PERCENT;
  return Math.min(CHAT_MAX_PERCENT, Math.max(CHAT_MIN_PERCENT, Math.round(percent)));
}

export const useChatUi = create<ChatUiState>()(
  persist(
    (set) => ({
      open: false,
      splitPercent: CHAT_DEFAULT_PERCENT,
      setOpen: (open) => set({ open }),
      setSplitPercent: (percent) => set({ splitPercent: clampSplit(percent) }),
    }),
    {
      name: "kb-chat-ui",
      partialize: (state) => ({ splitPercent: state.splitPercent }),
    },
  ),
);
