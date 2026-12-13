import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { AXE_TAGS, expect, signedIn, test } from "./support";

const ECONOMICS_SHELF = "/shelves/00000000-0000-4000-8000-000000000011";

test.beforeEach(async ({ page }) => {
  await signedIn(page);
});

const panel = (page: Page) => page.getByRole("region", { name: "Assistant" });
const field = (page: Page) => page.getByRole("textbox", { name: "Your question" });
const log = (page: Page) => page.getByRole("log", { name: "Conversation" });
const answers = (page: Page) => page.getByRole("article", { name: "Answer" });
const chat = (page: Page, title: string) =>
  page.getByRole("button", { name: new RegExp("^" + title) });
const written = (page: Page) => answers(page).last().getByRole("button", { name: "Write again" });

async function openAssistant(page: Page, url = "/library") {
  await page.goto(url);
  await page.getByRole("button", { name: "Ask your books" }).click();
  await expect(answers(page)).toHaveCount(1);
}

async function send(page: Page, question: string) {
  await field(page).fill(question);
  await field(page).press("Enter");
}

async function showList(page: Page) {
  await page.getByRole("button", { name: "All chats" }).click();
  await expect(page.getByRole("heading", { name: "Your conversations" })).toBeFocused();
}

async function choose(page: Page, title: string, item: "Rename" | "Delete") {
  await page.getByRole("button", { name: "Options for " + title }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("creates, renames, switches and deletes conversations, and keeps them after a reload", async ({
  page,
}) => {
  await openAssistant(page);
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(field(page)).toBeFocused();
  await send(page, "What is active transport?");
  await expect(written(page)).toBeVisible();

  await showList(page);
  await choose(page, "What is active transport?", "Rename");
  const dialog = page.getByRole("dialog", { name: "Rename this conversation" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Energy in cells");
  await dialog.getByRole("button", { name: "Save name" }).click();
  await expect(dialog).toBeHidden();
  await expect(chat(page, "Energy in cells")).toBeVisible();
  await expect(page.getByRole("button", { name: "Options for Energy in cells" })).toBeFocused();

  await chat(page, "Osmosis questions").click();
  await expect(log(page)).toContainText("What is osmosis?");
  await expect(log(page)).not.toContainText("active transport?");

  await page.reload();
  await page.getByRole("button", { name: "Ask your books" }).click();
  await expect(log(page)).toContainText("What is active transport?");
  await showList(page);
  await expect(chat(page, "Energy in cells")).toBeVisible();

  await choose(page, "Energy in cells", "Delete");
  const confirm = page.getByRole("alertdialog", { name: "Delete this conversation?" });
  await confirm.getByRole("button", { name: "Delete conversation" }).click();
  await expect(chat(page, "Energy in cells")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Your conversations" })).toBeFocused();
  await page.reload();
  await page.getByRole("button", { name: "Ask your books" }).click();
  await showList(page);
  await expect(chat(page, "Economics revision")).toBeVisible();
  await expect(chat(page, "Energy in cells")).toHaveCount(0);
});

test("loses nothing when switching in the middle of an answer", async ({ page }) => {
  await openAssistant(page);
  await send(page, "Give me an overview [[slow]]");
  await expect(answers(page)).toHaveCount(2);

  await showList(page);
  await expect(chat(page, "Economics revision")).toContainText("Answering…");
  await chat(page, "Osmosis questions").click();
  await expect(log(page)).toContainText("What is osmosis?");
  await expect(log(page)).not.toContainText("Give me an overview");
  await send(page, "What about active transport?");
  await expect(written(page)).toBeVisible();
  await expect(answers(page)).toHaveCount(2);

  await showList(page);
  await chat(page, "Economics revision").click();
  await expect(log(page)).toContainText("Give me an overview");
  await expect(log(page)).not.toContainText("active transport");
  // Still being written, so it can still be stopped, and what arrived is there.
  await expect(answers(page).last()).toContainText("Here");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(answers(page).last()).toContainText("cut short");
});

test("opens a long history at its end", async ({ page }) => {
  await openAssistant(page);
  await page.evaluate(() => window.__kbMock?.setTokenDelay(0));
  for (let n = 1; n <= 6; n += 1) {
    await send(page, `Overview number ${n}`);
    await expect(answers(page)).toHaveCount(n + 1);
    await expect(written(page)).toBeVisible();
  }
  await page.reload();
  await page.getByRole("button", { name: "Ask your books" }).click();
  await expect(answers(page)).toHaveCount(7);
  await expect(written(page)).toBeInViewport();
  await expect(log(page).getByText("How is the market price")).not.toBeInViewport();
});

test("shows a deleted book as deleted, with no link to it", async ({ page }) => {
  await openAssistant(page, ECONOMICS_SHELF);
  const sources = answers(page).getByRole("list", { name: "Sources" });
  await expect(sources.getByRole("button")).toHaveCount(1);
  await page.getByRole("button", { name: "Options for Microeconomics Summary" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete book" }).click();
  await expect(sources).toContainText("Microeconomics Summary: book deleted");
  await expect(sources.getByRole("button")).toHaveCount(0);
});

test("has no accessibility violations in the list and its dialogs", async ({ page }) => {
  await openAssistant(page);
  await showList(page);
  // With a dialog open, only the dialog: the page behind it is dimmed and out of reach.
  const check = async (only?: string) => {
    const axe = new AxeBuilder({ page }).withTags(AXE_TAGS);
    if (only) axe.include(only);
    // A dialog that is still fading in has faded colors.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect((await axe.analyze()).violations).toEqual([]);
  };
  await check();
  await choose(page, "Osmosis questions", "Rename");
  await expect(page.getByRole("dialog")).toBeVisible();
  await check("[role=dialog]");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Options for Osmosis questions" })).toBeFocused();
  await choose(page, "Osmosis questions", "Delete");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await check("[role=alertdialog]");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("manages conversations inside the full-screen assistant", async ({ page }) => {
    await openAssistant(page);
    await showList(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await choose(page, "Osmosis questions", "Rename");
    await page.getByRole("textbox", { name: "Name" }).fill("Water");
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(chat(page, "Water")).toBeVisible();
    // Escape in a menu closes the menu, not the assistant.
    await page.getByRole("button", { name: "Options for Water" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await chat(page, "Water").click();
    await expect(panel(page)).toBeVisible();
    await expect(log(page)).toContainText("What is osmosis?");
    for (const name of ["All chats", "New chat", "Send"]) {
      const box = await page.getByRole("button", { name }).boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
  });
});
