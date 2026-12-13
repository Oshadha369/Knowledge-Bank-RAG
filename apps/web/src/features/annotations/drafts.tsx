"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

interface Drafts {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
  clear: (key: string) => void;
}

const DraftsContext = createContext<Drafts | null>(null);

/**
 * Keeps unfinished notes while the panel around them comes and goes: another tab, the panel closed and
 * opened, or moved over the book when the assistant takes its room. They last as long as the book is
 * open, so nothing reaches the next person who signs in.
 */
export function KeepDrafts({ children }: { children: ReactNode }) {
  const [store] = useState(() => new Map<string, unknown>());
  const drafts = useMemo<Drafts>(
    () => ({
      get: (key) => store.get(key),
      set: (key, value) => void store.set(key, value),
      clear: (key) => void store.delete(key),
    }),
    [store],
  );
  return <DraftsContext.Provider value={drafts}>{children}</DraftsContext.Provider>;
}

/** The unfinished text of one editor. Outside `KeepDrafts` nothing is kept. */
export function useDraft<T>(key: string) {
  const drafts = useContext(DraftsContext);
  return useMemo(
    () => ({
      read: () => drafts?.get(key) as T | undefined,
      keep: (value: T) => drafts?.set(key, value),
      drop: () => drafts?.clear(key),
    }),
    [drafts, key],
  );
}
