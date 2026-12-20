import { describe, expect, it } from "vitest";
import { CRITICAL_BELOW, isCritical, quotaLevel } from "./quota-level";

describe("quotaLevel", () => {
  it.each([
    [100, "healthy"],
    [75, "healthy"],
    [65.1, "healthy"],
    [65, "moderate"], // 65 itself is moderate: "above 65" is green
    [55, "moderate"],
    [45, "moderate"], // 45 itself is still moderate
    [44.9, "low"],
    [10, "low"],
    [0, "low"],
  ])("%s%% is %s", (percent, level) => {
    expect(quotaLevel(percent)).toBe(level);
  });

  it.each([null, undefined, Number.NaN, Number.POSITIVE_INFINITY])(
    "a value we do not have (%s) is unknown, never a colour",
    (value) => {
      expect(quotaLevel(value)).toBe("unknown");
    },
  );

  it("treats the last tenth as critical, and unknown as not critical", () => {
    expect(isCritical(CRITICAL_BELOW - 0.1)).toBe(true);
    expect(isCritical(CRITICAL_BELOW)).toBe(false);
    expect(isCritical(0)).toBe(true);
    expect(isCritical(null)).toBe(false);
  });
});
