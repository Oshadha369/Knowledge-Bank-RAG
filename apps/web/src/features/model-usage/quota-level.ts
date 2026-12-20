/** How much of an allowance is left, in the three bands the owner chose (20 December 2026). */
export type QuotaLevel = "healthy" | "moderate" | "low" | "unknown";

/** Below this the allowance is nearly gone and the page says so more loudly. */
export const CRITICAL_BELOW = 10;

/**
 * Above 65 % is healthy, 45 % to 65 % (both included) is moderate, below 45 % is low. A value we
 * do not have is unknown: it is never given a colour.
 */
export function quotaLevel(percent: number | null | undefined): QuotaLevel {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return "unknown";
  if (percent > 65) return "healthy";
  if (percent >= 45) return "moderate";
  return "low";
}

export function isCritical(percent: number | null | undefined): boolean {
  return (
    percent !== null &&
    percent !== undefined &&
    Number.isFinite(percent) &&
    percent < CRITICAL_BELOW
  );
}
