import {
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Hourglass,
  OctagonX,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { ModelStatus } from "@/lib/api/types";
import { isCritical, quotaLevel } from "./quota-level";

export type Tone = "healthy" | "moderate" | "low" | "limit" | "busy" | "neutral";

export interface Presentation {
  tone: Tone;
  /** The status in words, so that colour is never the only signal. */
  label: string;
  icon: LucideIcon;
  /** The remaining percentage when it is really known, otherwise null. */
  percent: number | null;
  critical: boolean;
}

/** What to show for one model. Every value comes from the server; nothing is made up here. */
export function presentModel(model: ModelStatus): Presentation {
  if (model.provider === "fake") {
    return {
      tone: "neutral",
      label: "Practice model",
      icon: CircleHelp,
      percent: null,
      critical: false,
    };
  }
  if (model.status === "daily_limit_reached") {
    return {
      tone: "limit",
      label: "Daily limit reached",
      icon: OctagonX,
      percent: 0,
      critical: true,
    };
  }
  const percent = model.remaining_percent;
  if (model.status === "busy") {
    return { tone: "busy", label: "Briefly busy", icon: Hourglass, percent, critical: false };
  }
  if (percent === null) {
    return model.status === "available"
      ? {
          tone: "neutral",
          label: "Working, usage not measured",
          icon: CircleCheck,
          percent: null,
          critical: false,
        }
      : {
          tone: "neutral",
          label: "No information yet",
          icon: CircleHelp,
          percent: null,
          critical: false,
        };
  }
  return presentPercent(percent);
}

/** What to show for an allowance with this much left (the three bands, and "almost out"). */
export function presentPercent(percent: number): Presentation {
  const critical = isCritical(percent);
  switch (quotaLevel(percent)) {
    case "healthy":
      return {
        tone: "healthy",
        label: "Healthy availability",
        icon: CircleCheck,
        percent,
        critical,
      };
    case "moderate":
      return {
        tone: "moderate",
        label: "Moderate availability",
        icon: CircleAlert,
        percent,
        critical,
      };
    default:
      return {
        tone: "low",
        label: critical ? "Almost out" : "Low availability",
        icon: TriangleAlert,
        percent,
        critical,
      };
  }
}

/** Classes for a tone: ring stroke, label text and the label's tinted background. */
export const TONE_CLASSES: Record<Tone, { stroke: string; text: string; chip: string }> = {
  healthy: { stroke: "stroke-success", text: "text-success", chip: "bg-success-tint text-success" },
  moderate: {
    stroke: "stroke-caution",
    text: "text-caution",
    chip: "bg-caution-tint text-caution",
  },
  low: {
    stroke: "stroke-destructive",
    text: "text-destructive",
    chip: "bg-destructive-tint text-destructive",
  },
  limit: {
    stroke: "stroke-destructive",
    text: "text-destructive",
    chip: "bg-destructive-tint text-destructive",
  },
  busy: { stroke: "stroke-caution", text: "text-caution", chip: "bg-caution-tint text-caution" },
  neutral: {
    stroke: "stroke-muted-foreground",
    text: "text-muted-foreground",
    chip: "bg-muted text-muted-foreground",
  },
};
