import { OctagonX } from "lucide-react";
import type { Profile } from "@/lib/api/types";
import { StatusChip } from "./model-card";
import { presentPercent, type Presentation } from "./present-model";
import { QuotaRing } from "./quota-ring";

/** Your own daily question limit: exact, because the app counts it itself. */
export function QuestionsCard({ profile }: { profile: Profile }) {
  const limit = profile.questions_daily_limit;
  const left = Math.max(0, limit - profile.questions_today);
  const percent = limit > 0 ? Math.round((1000 * left) / limit) / 10 : 0;
  const view: Presentation =
    left === 0
      ? { tone: "limit", label: "Daily limit reached", icon: OctagonX, percent: 0, critical: true }
      : presentPercent(percent);
  return (
    <section
      aria-label="Your questions today"
      className="flex flex-col gap-4 rounded-lg border-2 border-border p-5"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading text-xl font-semibold">Your questions today</h2>
          <p className="text-muted-foreground">
            Knowledge Bank limits how many questions you can ask each day.
          </p>
        </div>
        <StatusChip view={view} />
      </header>
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
        <QuotaRing
          percent={view.percent}
          tone={view.tone}
          critical={view.critical}
          label="Questions allowance"
        />
        <p className="text-lg">
          <span className="font-semibold">{left}</span> of {limit} questions left. Your count starts
          again tomorrow.
        </p>
      </div>
    </section>
  );
}
