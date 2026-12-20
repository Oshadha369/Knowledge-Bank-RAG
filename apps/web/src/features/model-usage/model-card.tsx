"use client";

import type { ReactNode } from "react";
import type { ModelStatus } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { formatDuration, formatResetTime, localZoneName, useCountdown } from "./countdown";
import { presentModel, TONE_CLASSES, type Presentation } from "./present-model";
import { QuotaRing } from "./quota-ring";

const PURPOSE = {
  embeddings: {
    title: "Reading and searching",
    detail: "Prepares your books and understands each question.",
  },
  answers: { title: "Writing answers", detail: "Writes the answers you read in the chat." },
} as const;

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[11rem_1fr] sm:gap-3">
      <dt className="font-semibold">{term}</dt>
      <dd className="text-muted-foreground">{children}</dd>
    </div>
  );
}

export function StatusChip({ view }: { view: Pick<Presentation, "tone" | "label" | "icon"> }) {
  const Icon = view.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold",
        TONE_CLASSES[view.tone].chip,
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
      {view.label}
    </span>
  );
}

/** When the allowance comes back: the time, the countdown and where the time comes from. */
function ResetRow({ model, onReached }: { model: ModelStatus; onReached: () => void }) {
  const left = useCountdown(model.resets_at, onReached);
  if (!model.resets_at || !model.reset_source) {
    return <Row term="Next reset">Not available: the provider has not said when it resets.</Row>;
  }
  const source =
    model.reset_source === "reported_by_provider"
      ? "Reported by Google"
      : `Google's published schedule: midnight ${model.reset_zone === "America/Los_Angeles" ? "Pacific time" : (model.reset_zone ?? "")}`;
  return (
    <Row term="Next reset">
      <span className="font-semibold text-foreground">{formatResetTime(model.resets_at)}</span>
      <br />
      {left !== null && left > 0 ? `in ${formatDuration(left)}` : "any moment now"}
      <br />
      <span className="text-sm">
        {source}. Shown in your time zone ({localZoneName()}).
      </span>
    </Row>
  );
}

export function ModelCard({ model, onReached }: { model: ModelStatus; onReached: () => void }) {
  const view = presentModel(model);
  const purpose = PURPOSE[model.purpose];
  return (
    <section
      aria-label={`${purpose.title}: ${model.model}`}
      className="flex flex-col gap-4 rounded-lg border-2 border-border p-5"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-heading text-xl font-semibold">{purpose.title}</h2>
          <p className="text-muted-foreground">{purpose.detail}</p>
          <p className="mt-1 text-sm break-all text-muted-foreground">
            Model: <span className="font-mono text-foreground">{model.model}</span>
          </p>
        </div>
        <StatusChip view={view} />
      </header>

      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
        <QuotaRing
          percent={view.percent}
          tone={view.tone}
          critical={view.critical}
          label={`${purpose.title} allowance`}
        />
        <dl className="grid w-full gap-3">
          <Row term="Status">{model.message}</Row>
          <Row term="Used today">
            {model.requests_today === null
              ? "Not available."
              : `${model.requests_today.toLocaleString()} requests, counted by Knowledge Bank`}
          </Row>
          <Row term="Daily allowance">
            {model.daily_limit === null
              ? "Google has not reported the size yet. It is shown after the first time the limit is reached."
              : `${model.daily_limit.toLocaleString()} requests, as reported by Google`}
          </Row>
          <Row term="Left today">
            {model.remaining === null || model.daily_limit === null
              ? "Not measured."
              : `${model.remaining.toLocaleString()} of ${model.daily_limit.toLocaleString()}`}
          </Row>
          <ResetRow model={model} onReached={onReached} />
        </dl>
      </div>
      {model.percent_basis ? (
        <p className="text-sm text-muted-foreground">
          The percentage is Knowledge Bank&apos;s own count against the allowance Google reported.
          Google&apos;s own count may be higher if the same key is used anywhere else.
        </p>
      ) : null}
    </section>
  );
}
