import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, signedIn, test } from "./support";

const BIOLOGY_SHELF = "/shelves/00000000-0000-4000-8000-000000000010";
const BIOLOGY_BOOK = "/documents/00000000-0000-4000-8000-000000000020";
/** The narrowest width WCAG asks for, and what 200% zoom leaves of a laptop screen. */
const NARROW = { width: 320, height: 640 };
const ZOOMED = { width: 640, height: 450 };

const sidewaysScroll = (element: Locator) =>
  element.evaluate((node) => node.scrollWidth - node.clientWidth);

async function box(element: Locator) {
  const found = await element.boundingBox();
  if (!found) throw new Error("not on screen");
  return found;
}

test.describe("with the sample library", () => {
  test.beforeEach(async ({ page }) => {
    await signedIn(page);
  });

  test("a dialog fits the narrowest screen", async ({ page }) => {
    await page.setViewportSize(NARROW);
    await page.goto(BIOLOGY_SHELF);
    await page.getByRole("button", { name: "Add books" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Choose books" })).toBeVisible();
    expect(await sidewaysScroll(dialog)).toBeLessThanOrEqual(0);
  });

  test("a tall dialog keeps its margin, its buttons in reach, and scrolls inside its edges", async ({
    page,
  }) => {
    await page.setViewportSize(ZOOMED);
    await page.goto("/library");
    await page.getByRole("button", { name: "New shelf" }).last().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("textbox", { name: "Shelf name" })).toBeFocused();

    const frame = await box(dialog);
    expect(frame.x).toBeGreaterThanOrEqual(16 - 1);
    expect(frame.x + frame.width).toBeLessThanOrEqual(ZOOMED.width - 16 + 1);
    expect(frame.y + frame.height).toBeLessThanOrEqual(ZOOMED.height);

    // The rounded box clips; only the area inside it scrolls, so the scrollbar cannot stick out.
    expect(
      await dialog.evaluate((node) => node.scrollHeight - node.clientHeight),
    ).toBeLessThanOrEqual(1);
    // The action is visible without scrolling, however much is above it.
    const create = await box(dialog.getByRole("button", { name: "Create shelf" }));
    expect(create.y + create.height).toBeLessThanOrEqual(frame.y + frame.height);
    await expect(dialog.getByRole("button", { name: "Close" })).toBeInViewport();
  });

  test("the menu does not pile its links up when the screen is short", async ({ page }) => {
    await page.setViewportSize(ZOOMED);
    await page.goto("/library");
    await page.getByRole("button", { name: "Shelves" }).click();
    const menu = page.getByRole("dialog");
    await expect(menu.getByRole("link", { name: /Study Skills/ })).toBeAttached();
    const create = await box(menu.getByRole("button", { name: "New shelf" }));
    const notes = await box(menu.getByRole("link", { name: "Your notes" }));
    expect(create.y + create.height).toBeLessThanOrEqual(notes.y);
  });

  test("shelf names stay whole with the assistant beside them", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/library");
    await page.getByRole("button", { name: "Ask your books" }).click();
    await expect(page.getByRole("region", { name: "Assistant" })).toBeVisible();
    const name = page.getByRole("main").getByText("Economics", { exact: true });
    await expect.poll(() => sidewaysScroll(name)).toBeLessThanOrEqual(0);
  });

  test("a book and the assistant keep room to read when the screen is short", async ({ page }) => {
    await page.setViewportSize(ZOOMED);
    await page.goto(BIOLOGY_BOOK);
    const pages = page.getByRole("region", { name: /^Pages of/ });
    await expect(pages.locator(".textLayer span").first()).toBeVisible();
    expect((await box(pages)).height).toBeGreaterThanOrEqual(200);

    await page.getByRole("button", { name: "Ask your books" }).click();
    const conversation = page.getByRole("log", { name: "Conversation" });
    await expect(conversation).toBeVisible();
    expect((await box(conversation)).height).toBeGreaterThanOrEqual(220);
  });

  for (const [name, path] of [
    ["a shelf", BIOLOGY_SHELF],
    ["the notes", "/notes"],
    ["search results", "/search?q=a"],
  ] as const) {
    test(`headings step down one level at a time on ${name}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator("main li h3").first()).toBeVisible();
      const results = await new AxeBuilder({ page }).withRules(["heading-order"]).analyze();
      expect(results.violations).toEqual([]);
    });
  }
});

async function createAccount(page: Page) {
  await page.goto("/sign-up");
  await page.getByLabel("What should we call you?").fill("Robin");
  await page.getByLabel("Email").fill("robin@example.com");
  await page.getByLabel("Password", { exact: true }).fill("reading-room-1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Code from your email").fill("123456");
  await page.getByRole("button", { name: "Confirm email" }).click();
}

test.describe("someone new", () => {
  test("is guided from a shelf to a book, and can put the guide away", async ({
    page,
    browserName,
  }) => {
    await createAccount(page);
    const guide = page.getByRole("region", { name: "Getting started" });
    await expect(guide).toBeVisible();
    const scan = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]);
    // Playwright's Firefox crashes while this scan reads the guide (cause not found; the page is
    // fine without the scan). Chromium and WebKit scan the guide, Firefox scans the rest.
    if (browserName === "firefox") scan.exclude("section[aria-labelledby=getting-started]");
    const results = await scan.analyze();
    expect(results.violations).toEqual([]);

    await page.getByRole("button", { name: "New shelf" }).first().click();
    await page.getByLabel("Shelf name").fill("Chemistry");
    await page.getByRole("button", { name: "Create shelf" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Chemistry" })).toBeVisible();
    await page.getByRole("link", { name: "All shelves" }).click();
    await expect(guide.getByRole("heading", { name: "Make a shelf (done)" })).toBeVisible();
    await expect(guide.getByRole("link", { name: "Open Chemistry" })).toBeVisible();

    await guide.getByRole("button", { name: "Hide this guide" }).click();
    await expect(guide).toBeHidden();
    await page.reload();
    await expect(page.getByRole("link", { name: /Chemistry/ }).first()).toBeVisible();
    await expect(guide).toBeHidden();
  });
});
