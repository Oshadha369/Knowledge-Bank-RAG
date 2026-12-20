import { TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { TONE_CLASSES, type Tone } from "./present-model";

const RADIUS = 52;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * A ring that shows how much of an allowance is left. The number is always written inside it, and
 * the label beside it says the same in words, so the colour is never the only signal. With no
 * known value the ring is empty and neutral. Close to empty it pulses, unless the reader has
 * asked for less motion.
 */
export function QuotaRing({
  percent,
  tone,
  critical,
  label,
}: {
  percent: number | null;
  tone: Tone;
  critical: boolean;
  /** What the ring measures, for people who cannot see it: "Embeddings allowance". */
  label: string;
}) {
  const known = percent !== null;
  const shown = known ? Math.min(100, Math.max(0, percent)) : 0;
  const colours = TONE_CLASSES[tone];
  const spoken = known ? `${label}: ${formatPercent(shown)} left` : `${label}: not measured`;
  return (
    <div
      role={known ? "meter" : "img"}
      aria-label={spoken}
      {...(known ? { "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": shown } : {})}
      className="relative size-36 shrink-0"
    >
      <svg
        viewBox="0 0 120 120"
        className={cn("size-full -rotate-90", critical && "motion-safe:animate-pulse")}
        aria-hidden="true"
      >
        <circle
          cx="60"
          cy="60"
          r={RADIUS}
          fill="none"
          strokeWidth="10"
          className={tone === "limit" ? "stroke-destructive/30" : "stroke-muted"}
        />
        {known ? (
          <circle
            cx="60"
            cy="60"
            r={RADIUS}
            fill="none"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - shown / 100)}
            className={cn(
              colours.stroke,
              "transition-[stroke-dashoffset] duration-500 motion-reduce:transition-none",
            )}
          />
        ) : (
          <circle
            cx="60"
            cy="60"
            r={RADIUS}
            fill="none"
            strokeWidth="4"
            strokeDasharray="4 8"
            className={colours.stroke}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {critical ? (
          <TriangleAlert className={cn("mb-0.5 size-5", colours.text)} aria-hidden="true" />
        ) : null}
        <span className="font-heading text-3xl leading-none font-bold text-foreground">
          {known ? formatPercent(shown) : "?"}
        </span>
        <span className="mt-1 text-sm text-muted-foreground">
          {known ? "left" : "not measured"}
        </span>
      </div>
    </div>
  );
}

/** 75 becomes "75%", 72.5 stays "72.5%". */
export function formatPercent(value: number): string {
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}
