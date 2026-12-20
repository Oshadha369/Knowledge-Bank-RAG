"use client";

import { useEffect, useState } from "react";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** "5 hours 18 minutes", "12 minutes", "45 seconds". Shows the two biggest units, rounded down. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "a moment";
  if (ms < MINUTE) return plural(Math.max(1, Math.floor(ms / SECOND)), "second");
  if (ms < HOUR) return plural(Math.floor(ms / MINUTE), "minute");
  if (ms < DAY) {
    const hours = Math.floor(ms / HOUR);
    const minutes = Math.floor((ms % HOUR) / MINUTE);
    return minutes > 0
      ? `${plural(hours, "hour")} ${plural(minutes, "minute")}`
      : plural(hours, "hour");
  }
  const days = Math.floor(ms / DAY);
  const hours = Math.floor((ms % DAY) / HOUR);
  return hours > 0 ? `${plural(days, "day")} ${plural(hours, "hour")}` : plural(days, "day");
}

/** The reset in the reader's own time zone, with the zone named, like "21 Dec 2026, 1:30 pm GMT+5:30". */
export function formatResetTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown";
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

/** The name of the reader's time zone, like "Asia/Colombo". */
export function localZoneName(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Milliseconds left until `iso`, or null without a time. Renders once a minute, and once a second
 * only in the last minute; it waits while the tab is hidden and catches up when it comes back, so
 * it never ticks for nothing. `onReached` runs once when the time passes.
 */
export function useCountdown(iso: string | null, onReached?: () => void): number | null {
  const target = iso ? new Date(iso).getTime() : null;
  const valid = target !== null && Number.isFinite(target);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!valid) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reached = false;

    function tick() {
      const current = Date.now();
      setNow(current);
      const left = (target as number) - current;
      if (left <= 0) {
        if (!reached) {
          reached = true;
          onReached?.();
        }
        return;
      }
      if (document.visibilityState === "hidden") return; // resumes when the tab is shown again
      // Every second in the last minute, otherwise on the next whole minute.
      const delay = left <= MINUTE ? SECOND : MINUTE - (current % MINUTE) || MINUTE;
      timer = setTimeout(tick, Math.min(delay, left));
    }

    function visible() {
      if (document.visibilityState === "visible") {
        clearTimeout(timer);
        tick();
      }
    }

    tick();
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [target, valid, onReached]);

  return valid ? (target as number) - now : null;
}
