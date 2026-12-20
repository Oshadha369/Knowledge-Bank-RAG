import { ApiProblem } from "./http-problem";
import type { ModelStatusScenario } from "./model-status";

export interface FailSpec {
  status: number;
  code: string;
  message?: string;
  /** How many requests fail. Default 1. */
  times?: number;
  /** Only requests whose address contains this text fail, for example "/mock-storage". Default: the next requests, whatever they are. */
  path?: string;
}

/** Knobs for making the mock slower, faster or broken. Tests and the browser console use them. */
export const controls = {
  /** Every request waits a random time in this range (ms), like a real network. */
  latencyMs: [120, 350] as [number, number],
  /** Pause between streamed answer pieces (ms). */
  tokenDelayMs: 35,
  /** How long a document stays in "Reading" after upload (ms). */
  processingMs: 5000,
  failNext: null as (FailSpec & { remaining: number }) | null,
  /** What the AI usage page shows: see `src/mocks/model-status.ts`. */
  modelStatus: "healthy" as ModelStatusScenario,
};

const DEFAULTS = {
  latencyMs: [120, 350] as [number, number],
  tokenDelayMs: 35,
  processingMs: 5000,
};

export function resetControls(): void {
  controls.latencyMs = [...DEFAULTS.latencyMs];
  controls.tokenDelayMs = DEFAULTS.tokenDelayMs;
  controls.processingMs = DEFAULTS.processingMs;
  controls.failNext = null;
  controls.modelStatus = "healthy";
}

/** Makes the mock instant. For tests. */
export function useInstantControls(): void {
  controls.latencyMs = [0, 0];
  controls.tokenDelayMs = 0;
  controls.processingMs = 0;
  controls.failNext = null;
  controls.modelStatus = "healthy";
}

export function failNext(spec: FailSpec): void {
  controls.failNext = { ...spec, remaining: spec.times ?? 1 };
}

export function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

/** Called at the start of every API request: waits, then throws if a failure was queued. */
export async function beforeRequest(url = ""): Promise<void> {
  const [min, max] = controls.latencyMs;
  await sleep(min + Math.random() * Math.max(0, max - min));
  const queued = controls.failNext;
  if (queued && queued.remaining > 0 && (!queued.path || url.includes(queued.path))) {
    queued.remaining -= 1;
    if (queued.remaining === 0) controls.failNext = null;
    throw new ApiProblem(
      queued.status,
      queued.code,
      queued.message ?? "Something went wrong. Please try again.",
    );
  }
}
