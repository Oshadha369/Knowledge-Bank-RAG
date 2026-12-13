import { create } from "zustand";
import { persist } from "zustand/middleware";

interface GuideState {
  /** People, by user id, who have finished or hidden the guide on this device. */
  hiddenFor: string[];
  hide: (userId: string) => void;
}

export const useGuide = create<GuideState>()(
  persist(
    (set) => ({
      hiddenFor: [],
      hide: (userId) =>
        set((state) =>
          state.hiddenFor.includes(userId) ? state : { hiddenFor: [...state.hiddenFor, userId] },
        ),
    }),
    { name: "kb-guide" },
  ),
);
