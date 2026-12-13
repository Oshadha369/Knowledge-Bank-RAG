import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { AXE_TAGS, expect, signedIn, test } from "./support";

const ECONOMICS_SHELF = "/shelves/00000000-0000-4000-8000-000000000011";

test.beforeEach(async ({ page }) => {
  await signedIn(page);
});

const panel = (page: Page) => page.getByRole("region", { name: "Assistant" });
const field = (page: Page) => page.getByRole("textbox", { name: "Your question" });
const answers = (page: Page) => page.getByRole("article", { name: "Answer" });
const sources = (page: Page) => answers(page).last().getByRole("list", { name: "Sources" });
const problem = (page: Page) => page.getByRole("log", { name: "Conversation" }).getByRole("alert");
const rewrite = (page: Page) => answers(page).last().getByRole("button", { name: "Write again" });

async function openAssistant(page: Page, url = "/library") {
  await page.goto(url);
  await page.getByRole("button", { name: "Ask your books" }).click();
  // The sample library already holds a conversation.
  await expect(answers(page)).toHaveCount(1);
}

async function mention(page: Page, typed: string, name: string) {
  await field(page).pressSequentially("@" + typed);
  await expect(page.getByRole("option", { name })).toHaveAttribute("aria-selected", "true");
  await field(page).press("Enter");
}

async function send(page: Page, question: string) {
  await field(page).fill(question);
  await field(page).press("Enter");
}

test("asks about two books by keyboard, cites only those, and opens a page beside the chat", async ({
  page,
}) => {
  await openAssistant(page);
  await expect(field(page)).toBeFocused();
  await mention(page, "Cell Biology No", "Cell Biology Notes");
  await mention(page, "Micro", "Microeconomics Summary");
  await send(page, "Give me an overview");
  await expect(rewrite(page)).toBeVisible();

  const listed = sources(page).getByRole("button");
  await expect(listed).toHaveCount(2);
  await expect(sources(page)).toContainText("Cell Biology Notes, page");
  await expect(sources(page)).toContainText("Microeconomics Summary, page");

  const cell = listed.filter({ hasText: "Cell Biology Notes" });
  const cited = /page (\d+)/.exec((await cell.textContent()) ?? "")?.[1] ?? "";
  await cell.click();
  const number = page.getByRole("textbox", { name: "Page" });
  await expect(page).toHaveURL(new RegExp(`page=${cited}$`));
  await expect(number).toHaveValue(cited);
  await expect(panel(page)).toBeVisible();

  // Chosen again after reading on, the same source goes back to its page.
  await expect(page.locator(".textLayer span").first()).toBeVisible();
  await number.fill("4");
  await number.press("Enter");
  await expect(number).toHaveValue("4");
  await cell.click();
  await expect(number).toHaveValue(cited);
});

test("stops an answer and keeps what had arrived", async ({ page }) => {
  await openAssistant(page);
  await send(page, "Give me an overview [[slow]]");
  // The sample conversation has one answer: wait for the new one before stopping it.
  await expect(answers(page)).toHaveCount(2);
  await expect(answers(page).last()).toContainText("Here");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(answers(page).last()).toContainText("cut short");
  await expect(answers(page).last()).toContainText("Here");
  await expect(rewrite(page)).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Ask your books" }).click();
  await expect(answers(page)).toHaveCount(2);
  await expect(answers(page).last()).toContainText("cut short");
});

for (const [what, marker, message] of [
  ["fails", "[[error]]", "taking a break"],
  ["loses the connection", "[[disconnect]]", "connection dropped"],
] as const) {
  test(`keeps the partial answer when it ${what} and offers another try`, async ({ page }) => {
    await openAssistant(page);
    await send(page, "Give me an overview " + marker);
    await expect(problem(page)).toContainText(message);
    await expect(answers(page)).toHaveCount(2);
    await expect(answers(page).last()).toContainText("Here");
    const retried = page.waitForRequest((request) => request.url().endsWith("/regenerate"));
    await problem(page).getByRole("button", { name: "Try again" }).click();
    await retried;
    await expect(problem(page)).toContainText(message);
    await expect(answers(page)).toHaveCount(2);
  });
}

test("says when no more questions can be asked, and keeps the question", async ({ page }) => {
  await openAssistant(page);
  await send(page, "One more [[quota]]");
  await expect(problem(page)).toContainText("limit for questions");
  await expect(field(page)).toHaveValue("One more [[quota]]");
});

test("searches the open shelf only when asked to", async ({ page }) => {
  await openAssistant(page, ECONOMICS_SHELF);
  await page.getByRole("checkbox", { name: "Search this shelf only" }).check();
  await send(page, "Give me an overview");
  await expect(rewrite(page)).toBeVisible();
  await expect(sources(page)).toContainText("Microeconomics Summary");
  await expect(sources(page)).not.toContainText("Cell Biology");
});

test("has no accessibility violations with an answer and the list of books open", async ({
  page,
}) => {
  await openAssistant(page);
  await send(page, "Give me an overview");
  await expect(rewrite(page)).toBeVisible();
  await field(page).pressSequentially("@");
  await expect(page.getByRole("option").first()).toBeVisible();
  const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(result.violations).toEqual([]);
});

test("returns to the button that opened it when closed", async ({ page }) => {
  await openAssistant(page);
  await panel(page).getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Ask your books" })).toBeFocused();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Escape closes the list of books first, and a source uncovers its page", async ({
    page,
  }) => {
    await openAssistant(page);
    await field(page).pressSequentially("@");
    await expect(page.getByRole("listbox")).toBeVisible();
    await field(page).press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Ask your books" })).toBeVisible();
    await field(page).fill("");

    await sources(page).getByRole("button").first().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/documents\/.+page=\d+/);
    await page.getByRole("button", { name: "Ask your books" }).click();
    await expect(answers(page)).toHaveCount(1);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(result.violations).toEqual([]);
  });
});
