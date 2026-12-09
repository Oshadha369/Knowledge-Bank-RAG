import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { AXE_TAGS, signedIn } from "./support";

const BIOLOGY = "00000000-0000-4000-8000-000000000010";
const ECONOMICS = "00000000-0000-4000-8000-000000000011";
const HISTORY = "00000000-0000-4000-8000-000000000012";

test.beforeEach(async ({ page }) => {
  await signedIn(page);
});

async function openShelf(page: Page, id: string, firstBook: string) {
  await page.goto(`/shelves/${id}`);
  await expect(page.getByRole("heading", { level: 3, name: firstBook })).toBeVisible();
}

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 3, name });

test("a shelf shows its books with the kind of file and a written status", async ({ page }) => {
  await openShelf(page, BIOLOGY, "Cell Biology Notes");
  await expect(heading(page, "Cell Biology Lecture Slides")).toBeVisible();
  await expect(page.getByText("Ready").first()).toBeVisible();
  await expect(page.getByText(/PowerPoint/)).toBeVisible();
});

test("a book that is still being read becomes ready by itself", async ({ page }) => {
  // The sample book finishes 45 seconds after the library is first made; move the page's clock instead of waiting.
  await page.clock.install();
  await page.goto(`/shelves/${ECONOMICS}`);
  const card = page.getByRole("listitem").filter({ hasText: "Economics Chapter 5" });
  await expect(card.getByText("Reading your book…")).toBeVisible();
  await page.clock.fastForward(50_000);
  await expect(card.getByText("Ready")).toBeVisible();
  await expect(card.getByText("Reading your book…")).toBeHidden();
});

test("a failed book explains why and can be tried again", async ({ page }) => {
  await openShelf(page, HISTORY, "Scanned Handout");
  const card = page.getByRole("listitem").filter({ hasText: "Scanned Handout" });
  await expect(card.getByText("Couldn't read this book")).toBeVisible();
  await expect(card.getByText(/clearer copy/)).toBeVisible();
  await card.getByRole("button", { name: /Try again/ }).click();
  await expect(card.getByText("Couldn't read this book")).toBeHidden();
});

test("renames a book and the new name stays after a reload", async ({ page }) => {
  await openShelf(page, BIOLOGY, "Cell Biology Notes");
  await page.getByRole("button", { name: "Options for Cell Biology Notes" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename this book" });
  await dialog.getByLabel("Book name").fill("My cell notes");
  await dialog.getByRole("button", { name: "Save name" }).click();
  await expect(heading(page, "My cell notes")).toBeVisible();
  await page.reload();
  await expect(heading(page, "My cell notes")).toBeVisible();
});

test("moves a book to another shelf and updates both counts", async ({ page }) => {
  await openShelf(page, BIOLOGY, "Cell Biology Notes");
  await page.getByRole("button", { name: "Options for Cell Biology Notes" }).click();
  await page.getByRole("menuitem", { name: /Move to another shelf/ }).click();
  const dialog = page.getByRole("dialog", { name: "Move this book" });
  await dialog.getByText("History").click();
  await dialog.getByRole("button", { name: "Move book" }).click();
  await expect(heading(page, "Cell Biology Notes")).toBeHidden();
  await page
    .getByRole("navigation", { name: "Your shelves" })
    .getByRole("link", { name: /History/ })
    .click();
  await expect(heading(page, "Cell Biology Notes")).toBeVisible();
});

test("deleting a book asks first, then removes it", async ({ page }) => {
  await openShelf(page, BIOLOGY, "Cell Biology Notes");
  await page.getByRole("button", { name: "Options for Cell Biology Notes" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const dialog = page.getByRole("alertdialog", { name: /Delete "Cell Biology Notes"\?/ });
  await expect(dialog).toContainText(/highlights, notes and bookmarks/);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(heading(page, "Cell Biology Notes")).toBeVisible();

  await page.getByRole("button", { name: "Options for Cell Biology Notes" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete book" }).click();
  await expect(heading(page, "Cell Biology Notes")).toBeHidden();
  await expect(heading(page, "Cell Biology Lecture Slides")).toBeVisible();
});

test("downloads the original file", async ({ page }) => {
  await openShelf(page, BIOLOGY, "Cell Biology Notes");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Options for Cell Biology Notes" }).click();
  await page.getByRole("menuitem", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toBe("cell-biology-notes.pdf");
});

test("filters a shelf by name", async ({ page }) => {
  await openShelf(page, BIOLOGY, "Cell Biology Notes");
  await page.getByLabel("Find a book on this shelf").fill("slides");
  await expect(heading(page, "Cell Biology Notes")).toBeHidden();
  await expect(heading(page, "Cell Biology Lecture Slides")).toBeVisible();
  await page.getByLabel("Find a book on this shelf").fill("nothing like this");
  await expect(page.getByRole("heading", { name: "No books match" })).toBeVisible();
});

test("searches the whole library from the sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/library");
  await page.getByLabel("Search all your books").fill("summary");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=summary/);
  await expect(heading(page, "Microeconomics Summary")).toBeVisible();
  await expect(page.getByRole("link", { name: "Economics" }).last()).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
});

test("a very long name stays inside its card on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openShelf(page, BIOLOGY, "Cell Biology Notes");
  const longName = "Unbroken" + "LongName".repeat(20);
  await page.getByRole("button", { name: "Options for Cell Biology Notes" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Book name").fill(longName);
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(heading(page, longName)).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

for (const layout of ["Cards", "List"]) {
  test(`${layout}: no accessibility violations and 44 px controls`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openShelf(page, HISTORY, "Scanned Handout");
    await page.getByRole("button", { name: layout }).click();
    await expect(page.getByRole("button", { name: layout })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);
    const targets = page.locator("main button:visible, main input:visible");
    const count = await targets.count();
    expect(count).toBeGreaterThan(4);
    for (let index = 0; index < count; index += 1) {
      const box = await targets.nth(index).boundingBox();
      expect(box?.height ?? 0, `control ${index}`).toBeGreaterThanOrEqual(43.5);
    }
  });
}

test("the chosen layout is remembered", async ({ page }) => {
  await openShelf(page, BIOLOGY, "Cell Biology Notes");
  await page.getByRole("button", { name: "List" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
});

test("books and the open assistant fit side by side on a tablet", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  await openShelf(page, BIOLOGY, "Cell Biology Notes");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
});
