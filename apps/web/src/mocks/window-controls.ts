import { resetAccounts } from "./auth/accounts";
import { controls, failNext, resetControls, type FailSpec } from "./controls";
import { resetDb } from "./db/store";
import type { ModelStatusScenario } from "./model-status";

export interface KbMockControls {
  /** Back to the sample data (or a brand-new empty account) and the sample reader's account, then reloads. */
  reset(options?: { empty?: boolean }): Promise<void>;
  /** Makes every request wait between `min` and `max` ms. */
  setLatency(min: number, max?: number): void;
  /** Pause between streamed answer pieces, in ms. */
  setTokenDelay(ms: number): void;
  /** How long a new upload stays in "Reading", in ms. */
  setProcessingTime(ms: number): void;
  /** Makes the next request(s) fail, for example `{ status: 500, code: "internal_error" }`. */
  failNext(spec: FailSpec): void;
  /** What the AI usage page shows: healthy, moderate, low, critical, busy, daily-limit, unknown or practice. */
  setModelStatus(scenario: ModelStatusScenario): void;
  /** Restores the default speeds and clears queued failures. */
  resetControls(): void;
}

declare global {
  interface Window {
    __kbMock?: KbMockControls;
  }
}

/** Adds `window.__kbMock` so developers and Playwright can steer the mock from the console. */
export function installWindowControls(): void {
  window.__kbMock = {
    async reset(options) {
      resetControls();
      await resetAccounts();
      await resetDb(options);
      window.location.reload();
    },
    setLatency(min, max = min) {
      controls.latencyMs = [min, max];
    },
    setTokenDelay(ms) {
      controls.tokenDelayMs = ms;
    },
    setProcessingTime(ms) {
      controls.processingMs = ms;
    },
    setModelStatus(scenario) {
      controls.modelStatus = scenario;
    },
    failNext,
    resetControls,
  };
}
