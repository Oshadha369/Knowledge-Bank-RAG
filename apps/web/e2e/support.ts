import type { Page } from "@playwright/test";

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

export const SAMPLE_EMAIL = "reader@example.com";
export const SAMPLE_PASSWORD = "reading-room-1";
export const SAMPLE_CODE = "123456";
export const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21aa"];
