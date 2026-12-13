import type { Page } from "@playwright/test";
import type { SampleDoc } from "../src/mocks/sample-docs/content";
import { buildPdf } from "../src/mocks/sample-docs/pdf-writer";
import { expect, signedIn, test } from "./support";

/*
  The acceptance criteria of the SRS (section 7) as one story, told by someone new who uses only what
  is on the screen. Section numbers in the step names are SRS requirements.
*/

function book(title: string, line: string): SampleDoc {
  return {
    key: "study-guide",
    title,
    pages: [
      { heading: title, paragraphs: [line] },
      { heading: `${title}, page two`, paragraphs: ["The second page."] },
    ],
  };
}

const BOOKS = [
  book("Volcanoes", "Magma that reaches the surface is called lava."),
  book("Glaciers", "A glacier is a slow river of ice."),
  book("Deserts", "A desert receives very little rain."),
];
const LINE = "Magma that reaches";

const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Highlight the selected text" });
const marks = (page: Page) => page.getByRole("complementary", { name: "Marks in this book" });
const assistant = (page: Page) => page.getByRole("region", { name: "Assistant" });
const question = (page: Page) => page.getByRole("textbox", { name: "Your question" });
const lastAnswer = (page: Page) => page.getByRole("article", { name: "Answer" }).last();

async function selectLine(page: Page, text: string) {
  const span = page.locator('[data-page="1"] .textLayer span', { hasText: text }).first();
  await span.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  });
  await expect(toolbar(page)).toBeVisible();
}

/** Types "@" and the start of a name, then chooses the book once it is the one highlighted. */
async function mention(page: Page, name: string) {
  await question(page).pressSequentially(`@${name.slice(0, 5)}`);
  await expect(page.getByRole("option", { name, selected: true })).toBeVisible();
  await page.keyboard.press("Enter");
}

test("a new reader goes from signing up to asking about their own books", async ({ page }) => {
  test.slow();

  await test.step("registers (FR-001, FR-003)", async () => {
    await page.goto("/sign-up");
    await page.getByLabel("What should we call you?").fill("Ada");
    await page.getByLabel("Email").fill("ada@example.com");
    await page.getByLabel("Password", { exact: true }).fill("reading-room-1");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByLabel("Code from your email").fill("123456");
    await page.getByRole("button", { name: "Confirm email" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Your library" })).toBeVisible();
  });

  await test.step("creates a shelf and uploads PDFs that become Ready (FR-010, FR-020, FR-021)", async () => {
    await page.getByRole("button", { name: "New shelf" }).first().click();
    await page.getByLabel("Shelf name").fill("Geography");
    await page.getByRole("button", { name: "Create shelf" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Geography" })).toBeVisible();
    await page.getByRole("button", { name: "Add books" }).first().click();
    await page
      .getByRole("dialog")
      .getByLabel("Choose books from your computer")
      .setInputFiles(
        BOOKS.map((doc) => ({
          name: `${doc.title}.pdf`,
          mimeType: "application/pdf",
          buffer: Buffer.from(buildPdf(doc)),
        })),
      );
    await expect(page.getByRole("dialog").getByRole("status")).toContainText("3 of 3 added");
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    for (const doc of BOOKS) {
      await expect(page.getByRole("link", { name: `Open ${doc.title}` })).toBeVisible({
        timeout: 20_000,
      });
    }
  });

  await test.step("reads in the same page: zoom, highlight, note, bookmark (FR-030 to FR-035)", async () => {
    await page.getByRole("link", { name: "Open Volcanoes" }).click();
    await expect(page.locator(".textLayer span", { hasText: LINE }).first()).toBeVisible();

    const zoom = page.getByRole("group", { name: "Size of the pages" });
    const shown = zoom.locator("[aria-live]");
    const before = await shown.innerText();
    await zoom.getByRole("button", { name: "Smaller" }).click();
    await expect(shown).not.toHaveText(before);

    await selectLine(page, LINE);
    await toolbar(page).getByRole("button", { name: "Green" }).click();
    await expect(page.locator("[data-highlight]")).toHaveCount(1);
    // The bar goes once the highlight is saved; until then the text under it is still selected.
    await expect(toolbar(page)).toBeHidden();
    await page.locator(".textLayer span", { hasText: LINE }).first().click();
    await marks(page).getByLabel("Note on this highlight").fill("Lava is magma outside.");
    await marks(page).getByRole("button", { name: "Save" }).click();
    await expect(marks(page).getByText("Lava is magma outside.")).toBeVisible();

    const bookmark = page.getByRole("button", { name: "Bookmark", exact: true });
    await bookmark.click();
    await expect(bookmark).toHaveAttribute("aria-pressed", "true");
  });

  await test.step("finds all of it again after a reload (FR-036)", async () => {
    const chosen = await page
      .getByRole("group", { name: "Size of the pages" })
      .locator("[aria-live]")
      .innerText();
    // The place and zoom are saved a moment after the reader stops.
    await page.waitForTimeout(1500);
    await page.reload();
    await expect(page.locator("[data-highlight]")).toHaveCount(1);
    await expect(
      page.getByRole("group", { name: "Size of the pages" }).locator("[aria-live]"),
    ).toHaveText(chosen);
    await expect(page.getByRole("button", { name: "Bookmark", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("button", { name: "My marks" }).click();
    await expect(marks(page).getByText("Lava is magma outside.")).toBeVisible();
    await marks(page).getByRole("button", { name: "Close" }).click();
  });

  await test.step("opens the assistant beside the book, each taking half (FR-040, FR-041)", async () => {
    await page.getByRole("button", { name: "Ask your books" }).click();
    await expect(assistant(page)).toBeVisible();
    await expect
      .poll(async () => {
        const chat = await assistant(page).boundingBox();
        const pages = await page.getByRole("main").boundingBox();
        if (!chat || !pages) return Infinity;
        return Math.abs(chat.width - pages.width);
      })
      .toBeLessThan(12);
  });

  await test.step("asks about two books and is answered from those two only (FR-044, FR-046)", async () => {
    await mention(page, "Volcanoes");
    await mention(page, "Glaciers");
    await question(page).pressSequentially("What do these say?");
    await page.keyboard.press("Enter");
    const sources = lastAnswer(page).getByRole("list", { name: "Sources" });
    await expect(sources.getByRole("button")).toHaveCount(2);
    await expect(sources).toContainText("Volcanoes");
    await expect(sources).toContainText("Glaciers");
    await expect(sources).not.toContainText("Deserts");
  });

  await test.step("deletes a book: gone from the shelf, search, sources and mentions (FR-023)", async () => {
    // Left chosen for the next question, to see that it does not outlive its book.
    await mention(page, "Glaciers");
    await expect(page.getByRole("list", { name: "Books this question is about" })).toContainText(
      "Glaciers",
    );

    await page.getByRole("link", { name: "All shelves" }).click();
    await page
      .getByRole("main")
      .getByRole("link", { name: /Geography/ })
      .click();
    await page.getByRole("button", { name: "Options for Glaciers" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete book" }).click();
    await expect(page.getByRole("link", { name: "Open Glaciers" })).toBeHidden();

    await expect(lastAnswer(page)).toContainText("Glaciers: book deleted");
    await expect(lastAnswer(page).getByRole("button", { name: /Glaciers/ })).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Books this question is about" })).toBeHidden();
    await question(page).pressSequentially("@Glac");
    await expect(page.getByText("No finished book by that name.")).toBeVisible();
    await question(page).fill("");

    await page.getByRole("searchbox", { name: "Search all your books" }).fill("Glaciers");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Search results" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open Glaciers" })).toBeHidden();
    await expect(page.getByText(/No books/)).toBeVisible();
  });
});

const FORMATS = ["report.pdf", "essay.docx", "budget.xlsx", "talk.pptx", "list.txt", "ideas.md"];

test("books dropped on the window are added, and every format opens in the same page", async ({
  page,
}) => {
  test.slow();
  await signedIn(page);
  await page.goto("/shelves/00000000-0000-4000-8000-000000000013");
  await expect(page.getByRole("heading", { level: 1, name: "Study Skills" })).toBeVisible();
  await page.evaluate(() => window.__kbMock?.setProcessingTime(0));
  await page.getByRole("button", { name: "Add books" }).first().click();
  const dialog = page.getByRole("dialog");

  // Every format the app takes, and one it does not (FR-020, FR-025).
  const dropped = await page.evaluateHandle(
    (names) => {
      const transfer = new DataTransfer();
      for (const name of names) transfer.items.add(new File(["Sample text"], name));
      return transfer;
    },
    [...FORMATS, "film.mp4"],
  );
  await dialog.getByText("Drag books here").dispatchEvent("drop", { dataTransfer: dropped });
  await expect(dialog.getByRole("status")).toContainText("6 of 7 added");
  await expect(dialog.getByRole("listitem").filter({ hasText: "film.mp4" })).toContainText(
    "Not added.",
  );
  await dialog.getByRole("button", { name: "Done" }).click();

  // Word, Excel and PowerPoint are read like any other book (FR-030, FR-037). Until the real
  // backend converts them, the sample mode shows a stand-in PDF for their pages.
  for (const name of ["essay", "budget", "talk", "list", "ideas"]) {
    await page.getByRole("link", { name: `Open ${name}` }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page.locator(".textLayer span").first()).toBeVisible();
    await page.getByRole("link", { name: /^Back/ }).click();
  }
});
