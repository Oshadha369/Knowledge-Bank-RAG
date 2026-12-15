import { test as base, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export { expect } from "@playwright/test";

/**
 * Playwright's WebKit cannot keep a file in browser storage in the throwaway profile each test
 * normally gets, so the mock could not receive an upload. Safari can, so WebKit tests get a saved
 * profile of their own, thrown away afterwards. Other browsers are unchanged.
 */
export const test = base.extend({
  context: async (
    { context, browserName, playwright, baseURL, viewport, userAgent, hasTouch, isMobile },
    provide,
  ) => {
    if (browserName !== "webkit") return provide(context);
    const profile = await mkdtemp(join(tmpdir(), "kb-webkit-"));
    const saved = await playwright.webkit.launchPersistentContext(profile, {
      baseURL,
      viewport,
      userAgent,
      hasTouch,
      isMobile,
    });
    await provide(saved);
    await saved.close();
    // Windows can hold a file open a moment after the browser has closed. A leftover temporary
    // folder is not a reason to fail a test that passed.
    await rm(profile, { recursive: true, force: true, maxRetries: 10 }).catch(() => undefined);
  },
});

/**
 * Starts the page already signed in as the sample reader, by saving the sample session before the app
 * loads. Tests of the sign-in screens themselves go through the screens instead.
 */
export async function signedIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem(
      "kb-mock-session",
      JSON.stringify({
        userId: "00000000-0000-4000-8000-000000000001",
        email: "reader@example.com",
        displayName: "Sam Reader",
        token: "e2e-session",
        expiresAt: Date.now() + 3_600_000,
      }),
    );
  });
}

/**
 * Waits for fades and slides to end. A dialog counts as visible while it is still fading in, and a
 * color check at that moment measures blended colors. Endless animations are skipped, and one that is
 * cancelled counts as ended.
 */
export async function animationsDone(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished),
    );
  });
}

export const SAMPLE_EMAIL = "reader@example.com";
export const SAMPLE_PASSWORD = "reading-room-1";
export const SAMPLE_CODE = "123456";
export const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21aa"];
