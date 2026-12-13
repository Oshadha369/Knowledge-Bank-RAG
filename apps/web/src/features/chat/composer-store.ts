import { create } from "zustand";

/** The most books one question can name (the contract's limit). */
export const MAX_MENTIONS = 20;

export interface Mention {
  id: string;
  name: string;
}

interface ComposerState {
  /** The question being typed. Kept here so it survives the panel closing. */
  draft: string;
  mentions: Mention[];
  /** With no books named, search only the shelf that is open. */
  shelfOnly: boolean;
  setDraft: (draft: string) => void;
  addMention: (mention: Mention) => void;
  removeMention: (id: string) => void;
  setShelfOnly: (shelfOnly: boolean) => void;
}

export const useComposer = create<ComposerState>()((set) => ({
  draft: "",
  mentions: [],
  shelfOnly: false,
  setDraft: (draft) => set({ draft }),
  addMention: (mention) =>
    set((state) =>
      state.mentions.length >= MAX_MENTIONS || state.mentions.some((item) => item.id === mention.id)
        ? state
        : { mentions: [...state.mentions, mention] },
    ),
  removeMention: (id) =>
    set((state) => ({ mentions: state.mentions.filter((item) => item.id !== id) })),
  setShelfOnly: (shelfOnly) => set({ shelfOnly }),
}));
