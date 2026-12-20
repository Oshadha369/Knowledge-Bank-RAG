"use client";

import { CircleCheck, OctagonX, TriangleAlert, type LucideIcon } from "lucide-react";
import { useCallback } from "react";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { PageHeader } from "@/components/page-header";
import { useProfile } from "@/features/account";
import type { ModelStatus } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { GoBackButton } from "./go-back-button";
import { ModelCard } from "./model-card";
import { useModelStatus } from "./model-usage-queries";
import { presentModel } from "./present-model";
import { QuestionsCard } from "./questions-card";

interface Summary {
  icon: LucideIcon;
  title: string;
  text: string;
  className: string;
}

/** One sentence for the whole page: working, close to the limit, or stopped by a limit. */
function summarize(models: ModelStatus[]): Summary | null {
  const real = models.filter((model) => model.provider === "gemini");
  if (real.length === 0) return null;
  const views = real.map(presentModel);
  if (real.some((model) => model.status === "daily_limit_reached")) {
    return {
      icon: OctagonX,
      title: "The AI is paused until its allowance resets",
      text: "Reading new books and answering questions will not work until then. Your books and notes are safe.",
      className: "border-destructive bg-destructive-tint text-destructive",
    };
  }
  if (views.some((view) => view.tone === "low" || view.tone === "busy")) {
    return {
      icon: TriangleAlert,
      title: "The AI is close to its limit",
      text: "Everything still works. If it runs out, it pauses until the next reset.",
      className: "border-caution bg-caution-tint text-caution",
    };
  }
  // Nothing is close to a limit, and every model has answered: working. A model we know nothing
  // about yet makes no claim either way.
  if (real.every((model) => model.status === "available")) {
    return {
      icon: CircleCheck,
      title: "The AI is working normally",
      text: "Nothing needs your attention.",
      className: "border-success bg-success-tint text-success",
    };
  }
  return null;
}

export function ModelUsageView() {
  const status = useModelStatus();
  const profile = useProfile();
  const { refetch } = status;
  const reload = useCallback(() => void refetch(), [refetch]);

  const header = (
    <PageHeader
      title="AI usage"
      description="How much of the AI's daily allowance is left, and when it comes back."
      actions={<GoBackButton />}
    />
  );

  if (status.isPending) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <ListSkeleton rows={2} label="Loading AI usage" />
      </div>
    );
  }
  if (status.isError) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <ErrorState
          title="Couldn't load the AI usage"
          error={status.error}
          onRetry={() => void status.refetch()}
        />
      </div>
    );
  }

  const summary = summarize(status.data.models);
  return (
    <div className="flex flex-col gap-6">
      {header}
      {summary ? (
        <div
          role="status"
          className={cn("flex items-start gap-3 rounded-lg border-2 p-4", summary.className)}
        >
          <summary.icon className="mt-0.5 size-6 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-heading text-lg font-semibold">{summary.title}</p>
            <p className="text-foreground">{summary.text}</p>
          </div>
        </div>
      ) : null}
      {status.data.models.map((model) => (
        <ModelCard key={model.purpose} model={model} onReached={reload} />
      ))}
      {profile.data ? <QuestionsCard profile={profile.data} /> : null}
      <p className="text-muted-foreground">
        Google does not tell apps how much of a free allowance is left, so Knowledge Bank only shows
        what it can know for certain: what it used itself, and the limits Google reports when it
        reaches them. Anything else is shown as not available.
      </p>
    </div>
  );
}
