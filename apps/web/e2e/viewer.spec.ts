import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { SampleDoc } from "../src/mocks/sample-docs/content";
import { buildPdf } from "../src/mocks/sample-docs/pdf-writer";
import { AXE_TAGS, expect, signedIn, test } from "./support";

const BIOLOGY = "00000000-0000-4000-8000-000000000010";
const ECONOMICS = "00000000-0000-4000-8000-000000000011";
// Four pages, and the sample library has no remembered place for it.
const BOOK = "Microeconomics Summary";

test.beforeEach(async ({ page }) => {
  await signedIn(page);
});

const pageBox = (page: Page, n: number) => page.locator(`[data-page="${n}"]`);
const pageField = (page: Page) => page.getByRole("textbox", { name: "Page", exact: true });
const zoomGroup = (page: Page) => page.getByRole("group", { name: "Size of the pages" });
const zoomText = (page: Page) => zoomGroup(page).locator("[aria-live]");

/** Opens a sample book from its shelf with its Open button. */
async function openBook(page: Page, shelf: string, name: string) {
  await page.goto("/shelves/" + shelf);
  await page.getByRole("link", { name: "Open " + name }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(pageBox(page, 1).or(pageBox(page, 2)).locator("canvas").first()).toBeVisible();
}

/** Adds a file through the Add books window, as a reader would. */
async function upload(page: Page, name: string, buffer: Buffer) {
  await page.goto("/shelves/" + ECONOMICS);
  // The sample controls exist once the shelf has loaded.
  await expect(page.getByRole("heading", { level: 3, name: BOOK })).toBeVisible();
  await page.evaluate(() => window.__kbMock?.setProcessingTime(0));
  await page.getByRole("button", { name: "Add books" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Choose books from your computer")
    .setInputFiles({ name, mimeType: "application/pdf", buffer });
  await expect(dialog.getByRole("status")).toContainText("1 of 1 added");
  await dialog.getByRole("button", { name: "Done" }).click();
}

async function clickUploaded(page: Page, bookName: string) {
  const card = page.getByRole("listitem").filter({ hasText: bookName });
  await expect(card.getByText("Ready")).toBeVisible();
  await card.getByRole("link", { name: "Open " + bookName }).click();
}

async function openUploaded(page: Page, bookName: string) {
  await clickUploaded(page, bookName);
  await expect(page.getByRole("heading", { level: 1, name: bookName })).toBeVisible();
}

function longBook(pages: number): Buffer {
  const doc: SampleDoc = {
    key: "study-guide",
    title: "Long Reference",
    pages: Array.from({ length: pages }, (_, i) => ({
      heading: "Chapter " + (i + 1),
      paragraphs: ["This is the text of page " + (i + 1) + " in a very long reference book."],
    })),
  };
  return Buffer.from(buildPdf(doc));
}

test("a book opens in the same page, with text you can select", async ({ page }) => {
  await openBook(page, ECONOMICS, BOOK);
  await expect(page).toHaveURL(/\/documents\/[0-9a-f-]+$/);
  await expect(page.getByRole("link", { name: "Back to Economics" })).toBeVisible();
  await expect(pageField(page)).toHaveValue("1");
  await expect(page.getByText("of 4", { exact: true })).toBeVisible();

  const text = pageBox(page, 1).locator(".textLayer");
  await expect(text).toContainText("Economics begins with scarcity");
  const selected = await text.evaluate((layer) => {
    const span = layer.querySelector("span");
    if (!span) return 0;
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return selection?.toString().length ?? 0;
  });
  expect(selected).toBeGreaterThan(5);

  // Selecting text brings up the highlight bar over the tools, so put it away before going back.
  const highlightBar = page.getByRole("toolbar", { name: "Highlight the selected text" });
  await highlightBar.getByRole("button", { name: "Cancel" }).click();
  await expect(highlightBar).toBeHidden();

  await page.getByRole("link", { name: "Back to Economics" }).click();
  await expect(page).toHaveURL(new RegExp("/shelves/" + ECONOMICS + "$"));
});

test("a book you read before opens where you left off", async ({ page }) => {
  // The sample library remembers page 2 at 100% for this book.
  await openBook(page, BIOLOGY, "Cell Biology Notes");
  await expect(pageField(page)).toHaveValue("2");
  await expect(zoomText(page)).toHaveText("100%");
  await expect(pageBox(page, 2).locator("canvas")).toBeVisible();
  // A link to a page beats the remembered place.
  await page.goto(page.url() + "?page=1");
  await expect(pageField(page)).toHaveValue("1");
});

test("page buttons, the page box and a ?page= link all move to the right page", async ({
  page,
}) => {
  await openBook(page, ECONOMICS, BOOK);
  const url = page.url();
  await expect(page.getByRole("button", { name: "Previous" })).toBeDisabled();

  await page.getByRole("button", { name: "Next" }).click();
  await expect(pageField(page)).toHaveValue("2");
  await expect(pageBox(page, 2).getByText("Supply and Demand")).toBeVisible();

  await pageField(page).fill("4");
  await pageField(page).press("Enter");
  await expect(pageField(page)).toHaveValue("4");
  await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();

  await page.getByRole("button", { name: "Previous" }).click();
  await expect(pageField(page)).toHaveValue("3");

  // A page past the end opens the last page, and nonsense is ignored.
  await page.goto(url + "?page=99");
  await expect(pageField(page)).toHaveValue("4");
  await page.goto(url + "?page=2");
  await expect(pageField(page)).toHaveValue("2");
  await expect(pageBox(page, 2).getByText("Supply and Demand")).toBeVisible();
  // Nonsense opens the book where a plain link does: the remembered place. Which page that is
  // depends on whether the earlier visits stayed long enough to be saved.
  await page.goto(url);
  await expect(page.locator("[data-page] canvas").first()).toBeVisible();
  const remembered = await pageField(page).inputValue();
  await page.goto(url + "?page=abc");
  await expect(pageField(page)).toHaveValue(remembered);
});

test("zoom steps, fits to the width, and keeps your place", async ({ page }) => {
  await openBook(page, ECONOMICS, BOOK);
  const fit = zoomGroup(page).getByRole("button", { name: "Fit width" });
  const fitted = await pageBox(page, 1).boundingBox();
  await expect(fit).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Next" }).click();
  await expect(pageField(page)).toHaveValue("2");
  await zoomGroup(page).getByRole("button", { name: "Larger" }).click();
  await expect(fit).toHaveAttribute("aria-pressed", "false");
  const bigger = await pageBox(page, 2).boundingBox();
  expect(bigger?.width ?? 0).toBeGreaterThan((fitted?.width ?? 0) - 1);
  await expect(pageField(page)).toHaveValue("2");

  await zoomGroup(page).getByRole("button", { name: "Smaller" }).click();
  await zoomGroup(page).getByRole("button", { name: "Smaller" }).click();
  await expect(pageField(page)).toHaveValue("2");
  const smaller = await pageBox(page, 2).boundingBox();
  expect(smaller?.width ?? 0).toBeLessThan(bigger?.width ?? 0);

  await fit.click();
  await expect(fit).toHaveAttribute("aria-pressed", "true");
  const refit = await pageBox(page, 2).boundingBox();
  expect(Math.abs((refit?.width ?? 0) - (fitted?.width ?? 0))).toBeLessThan(2);
});

test("the last page and zoom are remembered", async ({ page }) => {
  await openBook(page, ECONOMICS, BOOK);
  const url = page.url();
  await zoomGroup(page).getByRole("button", { name: "Larger" }).click();
  await expect(zoomText(page)).toHaveText("200%");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(pageField(page)).toHaveValue("3");
  await page.waitForTimeout(1500); // the place is saved a moment after the reader stops

  await page.goto(url);
  await expect(pageField(page)).toHaveValue("3");
  await expect(zoomText(page)).toHaveText("200%");
  await expect(pageBox(page, 3).locator("canvas")).toBeVisible();
});

test("a long book stays quick: only the pages near the screen are drawn", async ({ page }) => {
  await upload(page, "long-reference.pdf", longBook(320));
  await openUploaded(page, "long-reference");
  await expect(page.getByText("of 320", { exact: true })).toBeVisible();

  const drawn = () => page.locator("canvas").count();
  await expect(pageBox(page, 1).locator("canvas")).toBeVisible();
  expect(await drawn()).toBeLessThan(8);

  await pageField(page).fill("300");
  await pageField(page).press("Enter");
  await expect(pageField(page)).toHaveValue("300");
  await expect(pageBox(page, 300).getByText("Chapter 300")).toBeVisible();
  expect(await drawn()).toBeLessThan(8);

  // Scrolling by hand also keeps the page number right and the page drawn.
  const region = page.getByRole("region", { name: /Pages of long-reference/ });
  await region.evaluate((element) => {
    element.scrollTop = element.scrollHeight / 2;
  });
  await expect(page.locator("canvas").first()).toBeVisible();
  await expect(pageField(page)).not.toHaveValue("300");
  expect(await drawn()).toBeLessThan(8);

  await page.goto(page.url().split("?")[0] + "?page=250");
  await expect(pageField(page)).toHaveValue("250");
  await expect(pageBox(page, 250).getByText("Chapter 250")).toBeVisible();
});

test("a damaged file shows a friendly message and a way out", async ({ page }) => {
  await upload(page, "damaged.pdf", Buffer.from("this is not a real PDF file at all"));
  // Not openUploaded(): the book's heading goes away as soon as the file fails to open.
  await clickUploaded(page, "damaged");
  const alert = page.getByRole("alert").filter({ hasText: "couldn't open this book" });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(alert.getByRole("button", { name: "Save the original" })).toBeVisible();
  await expect(page.getByText(/Invalid PDF|InvalidPDF|Exception|\.js:\d+/)).toBeHidden();
  await expect(page.getByRole("link", { name: "Back to Economics" })).toBeVisible();
});

test("a book that is still being read, or missing, says so", async ({ page }) => {
  await page.goto("/shelves/" + ECONOMICS);
  const card = page.getByRole("listitem").filter({ hasText: "Economics Chapter 5" });
  await expect(card.getByText("Reading your book…")).toBeVisible();
  await expect(card.getByRole("link", { name: /^Open / })).toHaveCount(0);

  await page.goto("/documents/00000000-0000-4000-8000-0000000000ff");
  await expect(page.getByRole("heading", { name: "We couldn't find this book" })).toBeVisible();
  await page.getByRole("link", { name: "Back to your library" }).click();
  await expect(page.getByRole("heading", { name: "Your library" })).toBeVisible();
});

test("the assistant opens beside the book and the pages refit", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await openBook(page, ECONOMICS, BOOK);
  const before = await pageBox(page, 1).boundingBox();
  await page
    .getByRole("button", { name: /Ask your books|Ask/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Ask your books" })).toBeVisible();
  await expect
    .poll(async () => (await pageBox(page, 1).boundingBox())?.width ?? 0)
    .toBeLessThan((before?.width ?? 0) - 20);
  await expect(pageField(page)).toHaveValue("1");
  await expect(pageBox(page, 1).locator("canvas")).toBeVisible();
});

test("selection rectangles stay the same fraction of the page at every zoom", async ({ page }) => {
  // The highlight approach (risk R06): a selection is stored as fractions of its page.
  await openBook(page, ECONOMICS, BOOK);
  const measure = () =>
    page.evaluate(() => {
      const box = document.querySelector('[data-page="1"]');
      const layer = box?.querySelector(".textLayer");
      if (!box || !layer) return null;
      const area = box.getBoundingClientRect();
      const target = Array.from(layer.querySelectorAll("span")).find((span) =>
        span.textContent?.includes("Economics begins"),
      );
      if (!target) return null;
      const range = document.createRange();
      range.selectNodeContents(target);
      return Array.from(range.getClientRects())
        .filter((r) => r.width > 1)
        .map((r) => ({
          x: (r.left - area.left) / area.width,
          y: (r.top - area.top) / area.height,
          w: r.width / area.width,
          h: r.height / area.height,
        }));
    });

  // The text of a page arrives bit by bit, and is redrawn once: wait for this line, not just any.
  await expect.poll(async () => (await measure())?.length ?? 0).toBeGreaterThan(0);
  const first = await measure();
  expect(first?.length).toBeGreaterThan(0);
  for (const button of ["Larger", "Larger", "Smaller", "Smaller", "Smaller", "Smaller"]) {
    const before = await pageBox(page, 1).boundingBox();
    await zoomGroup(page).getByRole("button", { name: button }).click();
    await expect
      .poll(async () => (await pageBox(page, 1).boundingBox())?.width)
      .not.toBe(before?.width);
    await expect(
      pageBox(page, 1).locator(".textLayer span", { hasText: "Economics begins" }),
    ).toBeVisible();
    // Give the text layer a moment to be redrawn at the new size.
    await page.waitForTimeout(300);
    const now = await measure();
    expect(now?.length).toBe(first?.length);
    now?.forEach((rect, index) => {
      const expected = first?.[index];
      for (const key of ["x", "y", "w", "h"] as const) {
        expect(Math.abs(rect[key] - (expected?.[key] ?? 0))).toBeLessThan(0.006);
      }
    });
  }
});

test("works with the keyboard, has no axe violations, and big targets", async ({ page }) => {
  await openBook(page, ECONOMICS, BOOK);
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);

  for (const control of await page.getByRole("main").locator("button, a, input").all()) {
    const box = await control.boundingBox();
    if (box) expect(box.height).toBeGreaterThanOrEqual(43.5);
  }

  // The pages can be reached and scrolled with the keyboard.
  await page.getByRole("region", { name: /Pages of/ }).focus();
  await page.keyboard.press("PageDown");
  await page.keyboard.press("End");
  await expect(pageField(page)).toHaveValue("4");
});

test("fits a phone, and the tools stay reachable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/shelves/" + ECONOMICS);
  await page.getByRole("link", { name: "Open " + BOOK }).click();
  await expect(pageBox(page, 1).locator("canvas")).toBeVisible();
  const box = await pageBox(page, 1).boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await expect(page.getByRole("button", { name: "Larger" })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(pageField(page)).toHaveValue("2");
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
});
