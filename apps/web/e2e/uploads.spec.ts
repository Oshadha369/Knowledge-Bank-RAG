import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { animationsDone, AXE_TAGS, expect, signedIn, test } from "./support";

const STUDY = "00000000-0000-4000-8000-000000000013";

test.beforeEach(async ({ page }) => {
  await signedIn(page);
});

async function openAddBooks(page: Page) {
  await page.goto(`/shelves/${STUDY}`);
  await expect(page.getByRole("heading", { level: 3, name: "Study Skills Guide" })).toBeVisible();
  await page.getByRole("button", { name: "Add books" }).first().click();
  return page.getByRole("dialog", { name: /Add books to Study Skills/ });
}

const text = (name: string, body = "Some words to read.\n") => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(body),
});

test("adds several books at once, and they appear on the shelf", async ({ page }) => {
  const dialog = await openAddBooks(page);
  await dialog
    .getByLabel("Choose books from your computer")
    .setInputFiles([
      text("revision-plan.txt"),
      { name: "ideas.md", mimeType: "text/markdown", buffer: Buffer.from("# Ideas\n") },
    ]);
  await expect(dialog.getByRole("status")).toContainText("2 of 2 added");
  await expect(dialog.getByText("Added. It is being read now.")).toHaveCount(2);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("heading", { level: 3, name: "revision-plan" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "ideas" })).toBeVisible();
});

test("one bad file does not stop the others, and says why", async ({ page }) => {
  const dialog = await openAddBooks(page);
  await dialog
    .getByLabel("Choose books from your computer")
    .setInputFiles([
      { name: "photo.png", mimeType: "image/png", buffer: Buffer.from("not really a picture") },
      text("good-notes.txt"),
      text("empty.txt", ""),
    ]);
  await expect(dialog.getByText(/"photo.png" isn't a kind of file we can read/)).toBeVisible();
  await expect(dialog.getByText(/"empty.txt" is empty/)).toBeVisible();
  await expect(dialog.getByText("Added. It is being read now.")).toBeVisible();
  await expect(dialog.getByRole("status")).toContainText("1 of 3 added");
  await dialog.getByRole("button", { name: /Remove photo.png/ }).click();
  await expect(dialog.getByText(/photo.png/)).toBeHidden();
});

test("a file over the size limit is refused and the limit is stated", async ({ page }) => {
  const dialog = await openAddBooks(page);
  await dialog.getByLabel("Choose books from your computer").evaluate((input: HTMLInputElement) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(51 * 1024 * 1024)], "huge.pdf"));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(dialog.getByText(/"huge.pdf" is too big/)).toBeVisible();
  await expect(dialog.getByText(/up to 50 MB/).first()).toBeVisible();
});

test("a refusal from the server for lack of storage is explained and nothing half-made is left", async ({
  page,
}) => {
  const dialog = await openAddBooks(page);
  await page.evaluate(() =>
    window.__kbMock?.failNext({
      status: 403,
      code: "quota_exceeded",
      path: "/documents/upload-url",
    }),
  );
  await dialog
    .getByLabel("Choose books from your computer")
    .setInputFiles(text("one-too-many.txt"));
  await expect(dialog.getByText(/isn't enough storage left/)).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("heading", { level: 3, name: "one-too-many" })).toBeHidden();
});

test("an interrupted upload can be tried again", async ({ page }) => {
  const dialog = await openAddBooks(page);
  await page.evaluate(() =>
    window.__kbMock?.failNext({ status: 500, code: "internal_error", path: "/mock-storage" }),
  );
  await dialog.getByLabel("Choose books from your computer").setInputFiles(text("flaky.txt"));
  await expect(dialog.getByText(/Not added\./)).toBeVisible();
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog.getByText("Added. It is being read now.")).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("heading", { level: 3, name: "flaky" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "flaky" })).toHaveCount(1);
});

test("a book still being read is right after a reload, and finishes by itself", async ({
  page,
}) => {
  const dialog = await openAddBooks(page);
  await dialog.getByLabel("Choose books from your computer").setInputFiles(text("slow-reader.txt"));
  await expect(dialog.getByText("Added. It is being read now.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.reload();
  const card = page.getByRole("listitem").filter({ hasText: "slow-reader" });
  await expect(card.getByText("Reading your book…")).toBeVisible();
  await expect(card.getByText("Ready")).toBeVisible({ timeout: 20_000 });
});

test("a book named like a broken file fails kindly and can be tried again", async ({ page }) => {
  const dialog = await openAddBooks(page);
  await dialog
    .getByLabel("Choose books from your computer")
    .setInputFiles(text("corrupt-scan.txt"));
  await expect(dialog.getByText("Added. It is being read now.")).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  const card = page.getByRole("listitem").filter({ hasText: "corrupt-scan" });
  await expect(card.getByText("Couldn't read this book")).toBeVisible({ timeout: 20_000 });
  await expect(card.getByRole("button", { name: /Try again/ })).toBeVisible();
});

test("the empty shelf offers to add books", async ({ page }) => {
  await page.goto("/library");
  await page.getByRole("button", { name: "New shelf" }).first().click();
  await page.getByLabel("Shelf name").fill("Fresh shelf");
  await page.getByRole("button", { name: "Create shelf" }).click();
  await expect(page.getByRole("heading", { name: "No books on this shelf yet" })).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "Add books" }).first().click();
  await expect(page.getByRole("dialog", { name: /Add books to Fresh shelf/ })).toBeVisible();
});

test("the window works with the keyboard and has no accessibility violations", async ({ page }) => {
  const dialog = await openAddBooks(page);
  await dialog
    .getByLabel("Choose books from your computer")
    .setInputFiles([
      { name: "photo.png", mimeType: "image/png", buffer: Buffer.from("x") },
      text("fine.txt"),
    ]);
  await expect(dialog.getByRole("status")).toContainText("1 of 2 added");
  await animationsDone(page);
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
  const targets = dialog.locator("button:visible");
  const count = await targets.count();
  for (let index = 0; index < count; index += 1) {
    const box = await targets.nth(index).boundingBox();
    expect(box?.height ?? 0, `button ${index}`).toBeGreaterThanOrEqual(43.5);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Add books" }).first()).toBeFocused();
});

test("on a phone the window fits and long file names stay inside it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const dialog = await openAddBooks(page);
  await dialog
    .getByLabel("Choose books from your computer")
    .setInputFiles(text("A".repeat(10) + "LongFileName".repeat(12) + ".txt"));
  await expect(dialog.getByText("Added. It is being read now.")).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(390);
  const overflow = await dialog.evaluate((node) => node.scrollWidth - node.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
