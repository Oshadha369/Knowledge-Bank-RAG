import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDuration, formatResetTime, useCountdown } from "./countdown";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

describe("formatDuration", () => {
  it.each([
    [45 * SECOND, "45 seconds"],
    [SECOND, "1 second"],
    [12 * MINUTE + 59 * SECOND, "12 minutes"],
    [HOUR, "1 hour"],
    [5 * HOUR + 18 * MINUTE + 40 * SECOND, "5 hours 18 minutes"],
    [26 * HOUR, "1 day 2 hours"],
    [48 * HOUR, "2 days"],
    [0, "a moment"],
    [-5, "a moment"],
    [Number.NaN, "a moment"],
  ])("%s ms reads as %s", (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});

describe("formatResetTime", () => {
  it("names the time zone and says unknown for nonsense", () => {
    expect(formatResetTime("2026-12-21T08:00:00Z")).toMatch(/2026/);
    expect(formatResetTime("not a time")).toBe("unknown");
  });
});

describe("useCountdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is null without a time, and for a time that is not one", () => {
    expect(renderHook(() => useCountdown(null)).result.current).toBeNull();
    expect(renderHook(() => useCountdown("junk")).result.current).toBeNull();
  });

  it("renders about once a minute while far away, not every second", () => {
    let renders = 0;
    renderHook(() => {
      renders += 1;
      return useCountdown("2026-12-20T14:00:00Z");
    });
    const before = renders;
    for (let minute = 0; minute < 5; minute += 1) {
      act(() => {
        vi.advanceTimersByTime(MINUTE);
      });
    }
    expect(renders - before).toBeLessThanOrEqual(6);
    expect(renders - before).toBeGreaterThanOrEqual(4);
  });

  it("counts down each second in the last minute and then reports once", () => {
    const reached = vi.fn();
    const { result } = renderHook(() => useCountdown("2026-12-20T12:00:30Z", reached));
    expect(result.current).toBe(30 * SECOND);
    act(() => {
      vi.advanceTimersByTime(10 * SECOND);
    });
    expect(result.current).toBe(20 * SECOND);
    expect(reached).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(25 * SECOND);
    });
    expect(result.current).toBeLessThanOrEqual(0);
    expect(reached).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(30 * SECOND);
    });
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it("stops ticking while the tab is hidden and catches up when it is shown", () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useCountdown("2026-12-20T14:00:00Z");
    });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    act(() => {
      vi.advanceTimersByTime(2 * MINUTE); // one more tick may run, then it waits
    });
    const hiddenRenders = renders;
    act(() => {
      vi.advanceTimersByTime(30 * MINUTE);
    });
    expect(renders).toBe(hiddenRenders);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current).toBe(2 * HOUR - 32 * MINUTE);
  });
});
