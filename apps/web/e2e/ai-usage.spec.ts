import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, signedIn, test } from "./support";

const SCENARIOS = [
  "healthy",
  "moderate",
  "low",
  "critical",
  "busy",
  "daily-limit",
  "unknown",
  "practice",
] as const;

/** What each scenario says in words, so the scan also proves the right content was on the page. */
const EXPECTED: Record<(typeof SCENARIOS)[number], RegExp> = {
  healthy: /Healthy availability/,
  moderate: /Moderate availability/,
  low: /Low availability/,
  critical: /Almost out/,
  busy: /Briefly busy/,
  "daily-limit": /Daily limit reached/,
  unknown: /No information yet/,
  practice: /Practice model/,
};

const PHONE = { width: 375, height: 700 };
const ZOOMED = { width: 640, height: 450 }; // a laptop screen at 200% zoom

/** Waits until the mock API is running, then picks what the usage page will show. */
async function chooseScenario(page: Page, scenario: (typeof SCENARIOS)[number]): Promise<void> {
  await page.goto("/library");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForFunction(() => Boolean(window.__kbMock));
  await page.evaluate((value) => window.__kbMock?.setModelStatus(value), scenario);
}

/** Opens the usage page with the sidebar link (a full page load would reset the mock). */
async function openUsage(page: Page, scenario: (typeof SCENARIOS)[number]): Promise<void> {
  await chooseScenario(page, scenario);
  await page.getByRole("link", { name: "AI usage" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "AI usage" })).toBeVisible();
  await expect(page.getByRole("region", { name: /Reading and searching/ })).toBeVisible();
}

test.describe("AI usage", () => {
  test.beforeEach(async ({ page }) => {
    await signedIn(page);
  });

  for (const scenario of SCENARIOS) {
    test(`has no accessibility violations: ${scenario}`, async ({ page, browserName }) => {
      await openUsage(page, scenario);
      await expect(
        page.getByRole("region", { name: /Reading and searching/ }).getByText(EXPECTED[scenario]),
      ).toBeVisible();
      const scan = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]);
      const results = await scan.analyze();
      expect(results.violations, browserName).toEqual([]);
    });
  }

  test("is reachable from the menu and from the account page, and Go back returns", async ({
    page,
  }) => {
    await page.goto("/library");
    await page.getByRole("link", { name: "AI usage" }).first().click();
    await expect(page).toHaveURL(/\/ai-usage$/);
    await page.getByRole("button", { name: "Go back" }).click();
    await expect(page).toHaveURL(/\/library$/);

    await page.goto("/account");
    await page.getByRole("link", { name: "See AI usage" }).click();
    await expect(page).toHaveURL(/\/ai-usage$/);
  });

  test("goes to the library when it is opened directly and Go back has nowhere to go", async ({
    page,
  }) => {
    await page.goto("/ai-usage");
    await page.getByRole("button", { name: "Go back" }).click();
    await expect(page).toHaveURL(/\/library$/);
  });

  test("fits a phone and a zoomed screen without sideways scrolling", async ({ page }) => {
    for (const size of [PHONE, ZOOMED]) {
      await page.setViewportSize(size);
      await page.goto("/ai-usage"); // healthy is where the mock starts
      await expect(page.getByRole("region", { name: /Reading and searching/ })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      for (const name of [/Reading and searching/, /Writing answers/]) {
        await expect(page.getByRole("region", { name })).toBeVisible();
      }
    }
  });

  test("shows the daily limit in words as well as colour, with a countdown", async ({ page }) => {
    await openUsage(page, "daily-limit");
    const card = page.getByRole("region", { name: /Reading and searching/ });
    await expect(card.getByText("Daily limit reached")).toBeVisible();
    await expect(card.getByRole("meter", { name: /0% left/ })).toBeVisible();
    await expect(card.getByText(/in 5 hours \d+ minutes/)).toBeVisible();
    await expect(page.getByText("The AI is paused until its allowance resets")).toBeVisible();
  });
});
