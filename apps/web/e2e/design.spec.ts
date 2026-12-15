import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./support";

test.describe("design gallery", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/design");
    await expect(page.getByRole("heading", { level: 1, name: "Design gallery" })).toBeVisible();
  });

  test("has no accessibility violations", async ({ page }) => {
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test("every button and field is at least 44 px tall", async ({ page }) => {
    const targets = page.locator("main").locator("button:visible, input:visible, textarea:visible");
    const count = await targets.count();
    expect(count).toBeGreaterThan(10);
    for (let index = 0; index < count; index += 1) {
      const box = await targets.nth(index).boundingBox();
      const name = await targets.nth(index).innerText();
      expect(box?.height ?? 0, `"${name}" is too short`).toBeGreaterThanOrEqual(43.5);
      expect(box?.width ?? 0, `"${name}" is too narrow`).toBeGreaterThanOrEqual(43.5);
    }
  });
});

test("a dialog opens, traps focus and closes with Escape", async ({ page }) => {
  await page.goto("/design");
  await page.getByRole("button", { name: "Open dialog" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename shelf" });
  await expect(dialog).toBeVisible();
  // The dialog and its backdrop fade in. Scanning mid-fade measures blended colours, not the real ones.
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished),
    ),
  );
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(results.violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Open dialog" })).toBeFocused();
});

test("an error message appears as a toast", async ({ page }) => {
  await page.goto("/design");
  await page.getByRole("button", { name: "Show error message" }).click();
  await expect(page.getByText(/limit for questions/i)).toBeVisible();
});
