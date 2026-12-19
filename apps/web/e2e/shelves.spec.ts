import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { animationsDone, expect, signedIn, test } from "./support";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21aa"];

test.beforeEach(async ({ page }) => {
  await signedIn(page);
});

async function openLibrary(page: Page) {
  await page.goto("/library");
  await expect(page.getByRole("link", { name: /Biology/ }).first()).toBeVisible();
}

// Each Playwright test gets a fresh browser, so the mock library starts from its samples.

test.describe("on a large screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("switching shelves takes one click and marks where you are", async ({ page }) => {
    await openLibrary(page);
    const sidebar = page.getByRole("navigation", { name: "Your shelves" });
    await sidebar.getByRole("link", { name: /Economics/ }).click();
    await expect(page).toHaveURL(/\/shelves\//);
    await expect(page.getByRole("heading", { level: 1, name: "Economics" })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: /Economics/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await sidebar.getByRole("link", { name: /Biology/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Biology" })).toBeVisible();
  });

  test("creates a shelf, refuses a duplicate name, and shows the new shelf in the sidebar", async ({
    page,
  }) => {
    await openLibrary(page);
    await page.getByRole("button", { name: "New shelf" }).first().click();
    const dialog = page.getByRole("dialog", { name: "New shelf" });
    await dialog.getByLabel("Shelf name").fill("biology");
    await dialog.getByRole("button", { name: "Create shelf" }).click();
    await expect(dialog.getByText(/already have a shelf/i)).toBeVisible();
    await expect(dialog.getByLabel("Shelf name")).toHaveValue("biology");

    await dialog.getByLabel("Shelf name").fill("Chemistry");
    await dialog.getByText("Purple").click();
    await dialog.getByRole("button", { name: "Create shelf" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Chemistry" })).toBeVisible();
    await expect(
      page
        .getByRole("navigation", { name: "Your shelves" })
        .getByRole("link", { name: /Chemistry/ }),
    ).toBeVisible();
  });

  test("a new shelf dialog works with the keyboard and has no accessibility violations", async ({
    page,
  }) => {
    await openLibrary(page);
    await page.getByRole("button", { name: "New shelf" }).first().click();
    const dialog = page.getByRole("dialog", { name: "New shelf" });
    await expect(dialog).toBeVisible();
    await page.keyboard.type("Physics");
    await expect(dialog.getByLabel("Shelf name")).toHaveValue("Physics");
    await animationsDone(page);
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("deleting a shelf says how many books go with it", async ({ page }) => {
    await openLibrary(page);
    await page.getByRole("button", { name: /Options for History/ }).click();
    await page.getByRole("menuitem", { name: /Delete shelf/ }).click();
    const dialog = page.getByRole("alertdialog", { name: /Delete "History"\?/ });
    await expect(dialog).toContainText("2 books");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("link", { name: /History/ }).first()).toBeVisible();

    await page.getByRole("button", { name: /Options for History/ }).click();
    await page.getByRole("menuitem", { name: /Delete shelf/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete shelf" }).click();
    await expect(page.getByRole("link", { name: /History/ })).toHaveCount(0);
  });

  test("an unknown shelf shows a friendly message", async ({ page }) => {
    await page.goto("/shelves/00000000-0000-4000-8000-00000000ffff");
    await expect(page.getByRole("alert").filter({ hasText: "Shelf not found" })).toContainText(
      /couldn't find that shelf/i,
    );
    await page.getByRole("link", { name: "Back to your library" }).click();
    await expect(page).toHaveURL(/\/library$/);
  });

  test("the assistant opens beside the page, and its divider moves by mouse and keyboard", async ({
    page,
  }) => {
    await openLibrary(page);
    await page.getByRole("button", { name: "Ask your books" }).click();
    const panel = page.getByRole("region", { name: "Assistant" });
    await expect(panel).toBeVisible();
    await expect(page.getByRole("button", { name: "Ask your books" })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Your library" })).toBeVisible();

    const divider = page.getByRole("separator", { name: /Resize the assistant/ });
    const width = async () => (await panel.boundingBox())?.width ?? 0;
    const start = await width();

    const box = await divider.boundingBox();
    if (!box) throw new Error("no divider");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 150, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    const afterMouse = await width();
    expect(afterMouse).toBeGreaterThan(start + 100);

    await divider.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    expect(await width()).toBeLessThan(afterMouse);

    await panel.getByRole("button", { name: "Close" }).click();
    await expect(panel).toBeHidden();
    await expect(page.getByRole("button", { name: "Ask your books" })).toBeVisible();
  });

  test("the library and the open assistant have no accessibility violations", async ({ page }) => {
    await openLibrary(page);
    await page.getByRole("button", { name: "Ask your books" }).click();
    await expect(page.getByRole("region", { name: "Assistant" })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });

  test("every button and link in the app frame is at least 44 px tall", async ({ page }) => {
    await openLibrary(page);
    const targets = page.locator("button:visible, nav a:visible, main a:visible");
    const count = await targets.count();
    expect(count).toBeGreaterThan(8);
    for (let index = 0; index < count; index += 1) {
      const box = await targets.nth(index).boundingBox();
      const name = (await targets.nth(index).innerText()).slice(0, 30);
      expect(box?.height ?? 0, `"${name}" is too short`).toBeGreaterThanOrEqual(43.5);
    }
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test("shelves are reachable from the menu button", async ({ page }) => {
    await openLibrary(page);
    await page.getByRole("button", { name: "Shelves" }).click();
    const menu = page.getByRole("dialog");
    await menu.getByRole("link", { name: /Economics/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Economics" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("the assistant fills the screen and closes", async ({ page }) => {
    await openLibrary(page);
    await page.getByRole("button", { name: "Ask your books" }).click();
    const panel = page.getByRole("dialog", { name: "Ask your books" });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(389);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
  });

  test("the library has no accessibility violations and does not scroll sideways", async ({
    page,
  }) => {
    await openLibrary(page);
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
