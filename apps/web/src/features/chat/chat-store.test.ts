import { beforeEach, describe, expect, it } from "vitest";
import {
  CHAT_DEFAULT_PERCENT,
  CHAT_MAX_PERCENT,
  CHAT_MIN_PERCENT,
  clampSplit,
  useChatUi,
} from "./chat-store";

beforeEach(() => useChatUi.setState({ open: false, splitPercent: CHAT_DEFAULT_PERCENT }));

describe("chat panel state", () => {
  it("starts closed", () => {
    expect(useChatUi.getState().open).toBe(false);
  });

  it("opens and closes", () => {
    useChatUi.getState().setOpen(true);
    expect(useChatUi.getState().open).toBe(true);
    useChatUi.getState().setOpen(false);
    expect(useChatUi.getState().open).toBe(false);
  });

  it("keeps the split between the limits", () => {
    expect(clampSplit(5)).toBe(CHAT_MIN_PERCENT);
    expect(clampSplit(99)).toBe(CHAT_MAX_PERCENT);
    expect(clampSplit(41.6)).toBe(42);
    expect(clampSplit(Number.NaN)).toBe(CHAT_DEFAULT_PERCENT);
  });

  it("remembers a dragged split but not whether the panel was open", () => {
    useChatUi.getState().setOpen(true);
    useChatUi.getState().setSplitPercent(55);
    expect(useChatUi.getState().splitPercent).toBe(55);
    const saved = JSON.parse(localStorage.getItem("kb-chat-ui") ?? "{}") as {
      state?: Record<string, unknown>;
    };
    expect(saved.state).toEqual({ splitPercent: 55 });
  });
});
