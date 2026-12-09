import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signedIn } from "./support";

test.beforeEach(async ({ page }) => {
  await signedIn(page);
});

test("the home address opens the library", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.getByRole("heading", { level: 1, name: "Your library" })).toBeVisible();
});

test("the library has no accessibility violations", async ({ page }) => {
  await page.goto("/library");
  await expect(page.getByRole("link", { name: /Biology/ }).first()).toBeVisible();
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(results.violations).toEqual([]);
});
