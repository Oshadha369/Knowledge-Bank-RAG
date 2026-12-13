/** An "@name" being typed, ending at the cursor. `start` is where the "@" is. */
export function findMention(text: string, cursor: number): { start: number; query: string } | null {
  const match = /(^|\s)@(?!\s)([^@\n]{0,60})$/.exec(text.slice(0, cursor));
  if (!match) return null;
  return { start: match.index + (match[1]?.length ?? 0), query: match[2] ?? "" };
}
