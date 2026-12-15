import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { SampleDoc } from "../src/mocks/sample-docs/content";
import { buildPdf } from "../src/mocks/sample-docs/pdf-writer";
import { animationsDone, AXE_TAGS, expect, signedIn, test } from "./support";

const ECONOMICS = "00000000-0000-4000-8000-000000000011";
// Cell Biology Notes: the sample library has two highlights, a bookmark and a note for it.
const BIOLOGY_BOOK = "/documents/00000000-0000-4000-8000-000000000020";
// A line on page 2 of it that has no highlight yet.
const LINE = "In a classroom experiment";

test.beforeEach(async ({ page }) => {
  await signedIn(page);
});

const pageBox = (page: Page, n: number) => page.locator('[data-page="' + n + '"]');
const textLine = (page: Page, n: number, text: string) =>
  pageBox(page, n).locator(".textLayer span", { hasText: text }).first();
const marksOn = (page: Page, n: number) => pageBox(page, n).locator("[data-highlight]");
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Highlight the selected text" });
const panel = (page: Page) => page.getByRole("complementary", { name: "Marks in this book" });
const zoomGroup = (page: Page) => page.getByRole("group", { name: "Size of the pages" });

async function openBook(page: Page, url = BIOLOGY_BOOK + "?page=2") {
  await page.goto(url);
  await expect(page.locator(".textLayer span").first()).toBeVisible();
}

/** Selects whole lines of text, as dragging over them would. */
async function select(page: Page, from: [number, string], to: [number, string] = from) {
  await textLine(page, ...from).waitFor();
  await textLine(page, ...to).waitFor();
  await page.evaluate(
    ([start, end]) => {
      const find = ([n, text]: [number, string]) =>
        Array.from(document.querySelectorAll('[data-page="' + n + '"] .textLayer span')).find(
          (span) => span.textContent?.includes(text),
        );
      const first = start && find(start)?.firstChild;
      const last = end && find(end)?.firstChild;
      if (!first || !last) throw new Error("text not found");
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(last, last.textContent?.length ?? 0);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    },
    [from, to] as [number, string][],
  );
  await expect(toolbar(page)).toBeVisible();
}

/** A highlight lies on its line when their edges are within a few pixels. */
async function expectOnLine(page: Page, n: number, text: string, color = "green") {
  await expect(async () => {
    // The text as a selection covers it, which is what a highlight is made from. Browsers disagree
    // on how tall that is compared with the box around the line.
    const line = await textLine(page, n, text).evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    });
    const boxes = await pageBox(page, n)
      .locator("[data-highlight].bg-highlight-" + color)
      .all();
    const gaps = await Promise.all(
      boxes.map(async (mark) => {
        const box = await mark.boundingBox();
        if (!box) return Infinity;
        return Math.max(
          Math.abs(box.x - line.x),
          Math.abs(box.y - line.y),
          Math.abs(box.width - line.width),
          Math.abs(box.height - line.height),
        );
      }),
    );
    expect(Math.min(...gaps)).toBeLessThan(3);
  }).toPass();
}

test("a highlight is made, shown, kept after a reload, edited and deleted", async ({ page }) => {
  await openBook(page);
  await expect(marksOn(page, 2)).toHaveCount(1);
  await select(page, [2, LINE]);
  await toolbar(page).getByRole("button", { name: "Green" }).click();
  await expect(toolbar(page)).toBeHidden();
  await expect(marksOn(page, 2)).toHaveCount(2);
  await expectOnLine(page, 2, LINE);

  await openBook(page);
  await expect(marksOn(page, 2)).toHaveCount(2);
  await expectOnLine(page, 2, LINE);

  // Clicking a highlight on the page opens it for editing.
  await textLine(page, 2, LINE).click();
  const note = panel(page).getByLabel("Note on this highlight");
  await expect(note).toBeVisible();
  await note.fill("Potato experiment");
  await panel(page).getByRole("button", { name: "Orange" }).click();
  await panel(page).getByRole("button", { name: "Save", exact: true }).click();
  // The form closes once the server has answered; its own text must not count as saved.
  await expect(panel(page).getByLabel("Note on this highlight")).toBeHidden();
  await expect(panel(page).getByText("Potato experiment")).toBeVisible();

  await openBook(page);
  await expectOnLine(page, 2, LINE, "orange");
  await page.getByRole("button", { name: "My marks" }).click();
  await expect(panel(page).getByText("Potato experiment")).toBeVisible();
  await panel(page).getByRole("button", { name: "Delete the orange highlight on page 2" }).click();
  await page.getByRole("button", { name: "Delete highlight" }).click();
  await expect(marksOn(page, 2)).toHaveCount(1);
});

test("a highlight stays on its text at 50%, 100% and 200% zoom and after a resize", async ({
  page,
}) => {
  await openBook(page);
  await select(page, [2, LINE]);
  await toolbar(page).getByRole("button", { name: "Green" }).click();
  await expectOnLine(page, 2, LINE);

  const zoomTo = async (label: string) => {
    const shown = zoomGroup(page).locator("[aria-live]");
    for (let i = 0; i < 8 && (await shown.innerText()) !== label; i++) {
      const before = await shown.innerText();
      const bigger = parseInt(before, 10) < parseInt(label, 10);
      await zoomGroup(page)
        .getByRole("button", { name: bigger ? "Larger" : "Smaller" })
        .click();
      // The next step counts from the zoom on screen, so it has to have changed first.
      await expect(shown).not.toHaveText(before);
    }
    await expect(shown).toHaveText(label);
  };
  for (const zoom of ["50%", "100%", "200%"]) {
    await zoomTo(zoom);
    await expectOnLine(page, 2, LINE);
  }
  await zoomGroup(page).getByRole("button", { name: "Fit width" }).click();
  await expectOnLine(page, 2, LINE);
  await page.setViewportSize({ width: 900, height: 700 });
  await expectOnLine(page, 2, LINE);
});

test("highlights sit on their text on turned pages", async ({ page }) => {
  const doc: SampleDoc = {
    key: "study-guide",
    title: "Turned",
    pages: ([90, 180, 270] as const).map((rotate) => ({
      heading: "Turned " + rotate,
      paragraphs: ["This line is on a page turned by " + rotate + " degrees."],
      rotate,
    })),
  };
  await page.goto("/shelves/" + ECONOMICS);
  await expect(
    page.getByRole("heading", { level: 3, name: "Microeconomics Summary" }),
  ).toBeVisible();
  await page.evaluate(() => window.__kbMock?.setProcessingTime(0));
  await page.getByRole("button", { name: "Add books" }).first().click();
  await page
    .getByRole("dialog")
    .getByLabel("Choose books from your computer")
    .setInputFiles({
      name: "turned.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(buildPdf(doc)),
    });
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await page.getByRole("link", { name: "Open turned" }).click();
  await expect(page.locator(".textLayer span").first()).toBeVisible();

  for (const [n, rotate] of [
    [1, 90],
    [2, 180],
    [3, 270],
  ] as const) {
    const field = page.getByRole("textbox", { name: "Page", exact: true });
    await field.fill(String(n));
    await field.press("Enter");
    const line = "turned by " + rotate;
    await select(page, [n, line]);
    await toolbar(page).getByRole("button", { name: "Green" }).click();
    await expect(marksOn(page, n)).toHaveCount(1);
    await expectOnLine(page, n, line);
    await zoomGroup(page).getByRole("button", { name: "Larger" }).click();
    await expectOnLine(page, n, line);
    await zoomGroup(page).getByRole("button", { name: "Fit width" }).click();
  }
});

test("a selection over two pages makes a highlight on each", async ({ page }) => {
  await openBook(page);
  await page.getByRole("button", { name: "Smaller" }).click();
  await page.getByRole("button", { name: "Smaller" }).click();
  await select(page, [2, "Plant cells"], [3, "Diffusion and"]);
  await toolbar(page).getByRole("button", { name: "Pink" }).click();
  await expect(toolbar(page)).toBeHidden();
  await expect(pageBox(page, 2).locator(".bg-highlight-pink").first()).toBeAttached();
  await expect(pageBox(page, 3).locator(".bg-highlight-pink").first()).toBeAttached();
});

test("a note can be added straight from a selection", async ({ page }) => {
  await openBook(page);
  await select(page, [2, LINE]);
  await toolbar(page).getByRole("button", { name: "Add a note" }).click();
  await panel(page).getByLabel("Note on this highlight").fill("Ask about turgor");
  await panel(page).getByRole("button", { name: "Save", exact: true }).click();
  // The form closes once the server has answered; its own text must not count as saved.
  await expect(panel(page).getByLabel("Note on this highlight")).toBeHidden();
  await expect(panel(page).getByText("Ask about turgor")).toBeVisible();
});

test("pages are bookmarked, found again and unmarked", async ({ page }) => {
  await openBook(page, BIOLOGY_BOOK + "?page=1");
  const bookmark = page.getByRole("button", { name: "Bookmark", exact: true });
  await expect(bookmark).toHaveAttribute("aria-pressed", "false");
  // It shows at once, so wait for the server before leaving the page.
  const saved = page.waitForResponse((response) => response.url().endsWith("/bookmarks"));
  await bookmark.click();
  await expect(bookmark).toHaveAttribute("aria-pressed", "true");
  await saved;

  await openBook(page, BIOLOGY_BOOK + "?page=3");
  await page.getByRole("button", { name: "My marks" }).click();
  await panel(page).getByRole("tab", { name: "Bookmarks" }).click();
  await panel(page).getByRole("button", { name: "Go to the bookmark on page 1" }).click();
  await expect(page.getByRole("textbox", { name: "Page", exact: true })).toHaveValue("1");
  await panel(page).getByRole("button", { name: "Remove the bookmark on page 1" }).click();
  await expect(bookmark).toHaveAttribute("aria-pressed", "false");
});

test("notes: about a book, about the library, edited and deleted, kept after a reload", async ({
  page,
}) => {
  await openBook(page);
  await page.getByRole("button", { name: "My marks" }).click();
  await panel(page).getByRole("tab", { name: "Notes" }).click();
  await panel(page).getByRole("button", { name: "New note" }).click();
  await panel(page).getByLabel("Note", { exact: true }).fill("Read this chapter twice");
  await panel(page).getByRole("button", { name: "Save note", exact: true }).click();
  // The form closes once the server has answered; its own text must not count as saved.
  await expect(panel(page).getByLabel("Note", { exact: true })).toBeHidden();
  await expect(panel(page).getByText("Read this chapter twice")).toBeVisible();

  await page.getByRole("link", { name: "Your notes" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your notes" })).toBeVisible();
  await expect(page.getByText("Read this chapter twice")).toBeVisible();
  await page.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Title (optional)").fill("Return date");
  await page.getByLabel("Note", { exact: true }).fill("Atlas due Monday");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  // The form closes once the server has answered; its own text must not count as saved.
  await expect(page.getByLabel("Note", { exact: true })).toBeHidden();
  await expect(page.getByText("Atlas due Monday")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Edit note: Return date" }).click();
  await page.getByLabel("Note", { exact: true }).fill("Atlas due Tuesday");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  // The form closes once the server has answered; its own text must not count as saved.
  await expect(page.getByLabel("Note", { exact: true })).toBeHidden();
  await expect(page.getByText("Atlas due Tuesday")).toBeVisible();
  await page.getByRole("button", { name: "Delete note: Return date" }).click();
  await page.getByRole("button", { name: "Delete note" }).click();
  await expect(page.getByText("Atlas due Tuesday")).toBeHidden();
});

test("everything is reachable by keyboard, with no axe violations", async ({ page }) => {
  await openBook(page);
  await page.getByRole("button", { name: "My marks" }).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page).getByText(/Yellow, page 2/)).toBeVisible();

  const reach = async (name: string) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const label = await page.evaluate(
        () =>
          document.activeElement?.getAttribute("aria-label") ??
          document.activeElement?.textContent ??
          "",
      );
      if (label.trim() === name) return;
    }
    throw new Error("Could not reach " + name);
  };
  await reach("Go to the yellow highlight on page 2");
  await reach("Edit the yellow highlight on page 2");
  await page.keyboard.press("Enter");
  await expect(panel(page).getByLabel("Note on this highlight")).toBeFocused();

  // A selection made with the keyboard or anything else puts the colours within reach of Tab.
  await select(page, [2, LINE]);
  await toolbar(page).getByRole("button", { name: "Green" }).focus();
  await page.keyboard.press("Enter");
  await expect(marksOn(page, 2)).toHaveCount(2);

  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
  for (const control of await page.getByRole("main").locator("button, a, input").all()) {
    const box = await control.boundingBox();
    if (box) expect(box.height).toBeGreaterThanOrEqual(43.5);
  }

  await page.goto("/notes");
  await expect(page.getByText("Exam on Friday")).toBeVisible();
  await expect(page.getByRole("link", { name: "Cell Biology Notes" })).toBeVisible();
  const notes = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(notes.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.html).join(" | "))).toEqual(
    [],
  );
});

test("on a phone the tools fit, and marks open over the book", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openBook(page);

  // Nothing in the toolbar is pushed off the side of the screen.
  for (const control of await page.getByRole("main").locator("button, a, input").all()) {
    const box = await control.boundingBox();
    if (box) expect(box.x + box.width).toBeLessThanOrEqual(390);
  }

  await select(page, [2, LINE]);
  const bar = await toolbar(page).boundingBox();
  const line = await textLine(page, 2, LINE).boundingBox();
  // The colour buttons do not hide the text being highlighted.
  expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBeLessThan(line?.y ?? 0);
  await toolbar(page).getByRole("button", { name: "Blue" }).click();
  await expect(marksOn(page, 2)).toHaveCount(2);

  await page.getByRole("button", { name: "My marks" }).click();
  const sheet = page.getByRole("dialog", { name: "My marks" });
  await expect(sheet.getByText(/Blue, page 2/)).toBeVisible();
  await animationsDone(page);
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
  await sheet.getByRole("button", { name: "Go to the blue highlight on page 2" }).click();
  await expect(sheet).toBeHidden();
});
