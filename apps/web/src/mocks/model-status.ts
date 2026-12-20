import type { components } from "@knowledge-bank/api-types";
import { controls } from "./controls";

type Report = components["schemas"]["ModelStatusReport"];
type Model = components["schemas"]["ModelStatus"];

/** The cases the AI usage page can be shown in. Steer them from the console: `__kbMock.setModelStatus("low")`. */
export type ModelStatusScenario =
  "healthy" | "moderate" | "low" | "critical" | "busy" | "daily-limit" | "unknown" | "practice";

const HOUR = 3_600_000;
const EMBEDDINGS = "gemini-embedding-2";
const ANSWERS = "gemini-3.5-flash-lite";

function hoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * HOUR).toISOString();
}

function base(
  model: string,
  purpose: Model["purpose"],
  overrides: Partial<Model> = {},
  provider: Model["provider"] = "gemini",
): Model {
  return {
    model,
    purpose,
    provider,
    status: "available",
    requests_today: 0,
    daily_limit: null,
    remaining: null,
    remaining_percent: null,
    percent_basis: null,
    resets_at: hoursFromNow(9),
    reset_source: "documented_schedule",
    reset_zone: "America/Los_Angeles",
    last_success_at: new Date(Date.now() - 4 * 60_000).toISOString(),
    message: "Working normally.",
    ...overrides,
  };
}

/** Counted use against a reported daily size, like the real server computes it. */
function counted(used: number, limit: number): Partial<Model> {
  const remaining = Math.max(0, limit - used);
  return {
    requests_today: used,
    daily_limit: limit,
    remaining,
    remaining_percent: Math.round((1000 * remaining) / limit) / 10,
    percent_basis: "counted_by_app",
  };
}

export function modelStatusReport(): Report {
  const scenario = controls.modelStatus;
  const generated_at = new Date().toISOString();
  switch (scenario) {
    case "healthy":
      return {
        generated_at,
        models: [
          base(EMBEDDINGS, "embeddings", counted(180, 1000)),
          base(ANSWERS, "answers", { requests_today: 42 }),
        ],
      };
    case "moderate":
      return {
        generated_at,
        models: [
          base(EMBEDDINGS, "embeddings", counted(450, 1000)),
          base(ANSWERS, "answers", { requests_today: 42 }),
        ],
      };
    case "low":
      return {
        generated_at,
        models: [
          base(EMBEDDINGS, "embeddings", counted(700, 1000)),
          base(ANSWERS, "answers", { requests_today: 42 }),
        ],
      };
    case "critical":
      return {
        generated_at,
        models: [
          base(EMBEDDINGS, "embeddings", counted(960, 1000)),
          base(ANSWERS, "answers", { requests_today: 42 }),
        ],
      };
    case "busy":
      return {
        generated_at,
        models: [
          base(EMBEDDINGS, "embeddings", {
            ...counted(300, 1000),
            status: "busy",
            resets_at: new Date(Date.now() + 45_000).toISOString(),
            reset_source: "reported_by_provider",
            reset_zone: null,
            message: "The model asked us to slow down for a moment. It should work again shortly.",
          }),
          base(ANSWERS, "answers", { requests_today: 42 }),
        ],
      };
    case "daily-limit":
      return {
        generated_at,
        models: [
          base(EMBEDDINGS, "embeddings", {
            requests_today: 1000,
            daily_limit: 1000,
            remaining: 0,
            remaining_percent: 0,
            percent_basis: "counted_by_app",
            status: "daily_limit_reached",
            resets_at: hoursFromNow(5.3),
            reset_source: "reported_by_provider",
            reset_zone: null,
            message:
              "Today's allowance for this model is used up. It will work again after the reset.",
          }),
          base(ANSWERS, "answers", { requests_today: 42 }),
        ],
      };
    case "practice":
      return {
        generated_at,
        models: [
          base(
            "fake-embedding",
            "embeddings",
            {
              status: "unknown",
              requests_today: null,
              resets_at: null,
              reset_source: null,
              reset_zone: null,
              last_success_at: null,
              message: "This server uses a built-in practice model, so there is no usage to show.",
            },
            "fake",
          ),
          base(
            "fake-answers",
            "answers",
            {
              status: "unknown",
              requests_today: null,
              resets_at: null,
              reset_source: null,
              reset_zone: null,
              last_success_at: null,
              message: "This server uses a built-in practice model, so there is no usage to show.",
            },
            "fake",
          ),
        ],
      };
    case "unknown":
      return {
        generated_at,
        models: [
          base(EMBEDDINGS, "embeddings", {
            status: "unknown",
            requests_today: null,
            resets_at: null,
            reset_source: null,
            reset_zone: null,
            last_success_at: null,
            message: "Usage information is not available right now.",
          }),
          base(ANSWERS, "answers", {
            status: "unknown",
            requests_today: null,
            resets_at: null,
            reset_source: null,
            reset_zone: null,
            last_success_at: null,
            message: "Usage information is not available right now.",
          }),
        ],
      };
  }
}
