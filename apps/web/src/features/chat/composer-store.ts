import { create } from "zustand";

/** The most books one question can name (the contract's limit). */
export const MAX_MENTIONS = 20;

export interface Mention {
  id: string;
  name: string;
}

export interface Draft {
  draft: string;
  mentions: Mention[];
}

export const EMPTY_DRAFT: Draft = { draft: "", mentions: [] };

interface ComposerState {
  /**
   * What is being typed, for each conversation on its own, so switching never carries a question
   * into another one. Kept here so it also survives the panel closing.
   */
  drafts: Record<string, Draft>;
  /** With no books named, search only the shelf that is open. */
  shelfOnly: boolean;
  setDraft: (key: string, draft: string) => void;
  setQuestion: (key: string, question: Draft) => void;
  addMention: (key: string, mention: Mention) => void;
  removeMention: (key: string, id: string) => void;
  setShelfOnly: (shelfOnly: boolean) => void;
  /** Moves what was typed when a conversation gets its real id. */
  move: (from: string, to: string) => void;
  forget: (key: string) => void;
}

function change(
  state: ComposerState,
  key: string,
  edit: (draft: Draft) => Partial<Draft>,
): Pick<ComposerState, "drafts"> {
  const before = state.drafts[key] ?? EMPTY_DRAFT;
  return { drafts: { ...state.drafts, [key]: { ...before, ...edit(before) } } };
}

export const useComposer = create<ComposerState>()((set) => ({
  drafts: {},
  shelfOnly: false,
  setDraft: (key, draft) => set((state) => change(state, key, () => ({ draft }))),
  setQuestion: (key, question) => set((state) => change(state, key, () => question)),
  addMention: (key, mention) =>
    set((state) =>
      change(state, key, ({ mentions }) => ({
        mentions:
          mentions.length >= MAX_MENTIONS || mentions.some((item) => item.id === mention.id)
            ? mentions
            : [...mentions, mention],
      })),
    ),
  removeMention: (key, id) =>
    set((state) =>
      change(state, key, ({ mentions }) => ({
        mentions: mentions.filter((item) => item.id !== id),
      })),
    ),
  setShelfOnly: (shelfOnly) => set({ shelfOnly }),
  move: (from, to) =>
    set((state) => {
      const { [from]: moved, ...rest } = state.drafts;
      return moved ? { drafts: { ...rest, [to]: moved } } : state;
    }),
  forget: (key) =>
    set((state) => {
      const rest = { ...state.drafts };
      delete rest[key];
      return { drafts: rest };
    }),
}));
