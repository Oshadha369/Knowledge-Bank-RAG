import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import {
  AXE_TAGS,
  SAMPLE_CODE,
  SAMPLE_EMAIL,
  SAMPLE_PASSWORD,
  expect,
  signedIn,
  test,
} from "./support";

async function signInThroughScreen(page: Page, password = SAMPLE_PASSWORD) {
  await page.getByLabel("Email", { exact: true }).fill(SAMPLE_EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.describe("signing in", () => {
  test("a signed-out visitor is sent to sign in, then back to the page they asked for", async ({
    page,
  }) => {
    await page.goto("/shelves/00000000-0000-4000-8000-000000000011");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fshelves%2F/);
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await signInThroughScreen(page);
    await expect(page).toHaveURL(/\/shelves\/00000000-0000-4000-8000-000000000011$/);
    await expect(page.getByRole("navigation", { name: "Your shelves" })).toBeVisible();
  });

  test("a wrong password gets a friendly message and nothing is lost", async ({ page }) => {
    await page.goto("/sign-in");
    await signInThroughScreen(page, "definitely-wrong");
    await expect(page.locator('form [role="alert"]')).toContainText(
      /email and password don't match/i,
    );
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue(SAMPLE_EMAIL);
    await expect(page).toHaveURL(/\/sign-in/);
  });

  test("the password can be shown, and Google sign-in works", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByLabel("Password", { exact: true }).fill("abc12345");
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await expect(page).toHaveURL(/\/library$/);
  });

  test("signing in survives a reload, and signing out ends it", async ({ page }) => {
    await page.goto("/sign-in");
    await signInThroughScreen(page);
    await expect(page).toHaveURL(/\/library$/);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Your library" })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto("/library");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Flibrary$/);
  });

  test("an ended session sends the person to sign in and back to the same place", async ({
    page,
  }) => {
    await signedIn(page);
    await page.goto("/library");
    await expect(page.getByRole("link", { name: /Biology/ }).first()).toBeVisible();
    await page.evaluate(() =>
      window.__kbMock?.failNext({ status: 401, code: "unauthorized", path: "/me" }),
    );
    await page.getByRole("link", { name: "Your account" }).click();
    await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount&expired=1/);
    await expect(page.getByRole("status")).toContainText(/session ended/i);
    await signInThroughScreen(page);
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
  });
});

test.describe("creating an account", () => {
  test("sign up, confirm the email with the code, and start with an empty library", async ({
    page,
  }) => {
    await page.goto("/sign-up");
    await page.getByLabel("What should we call you?").fill("Nia");
    await page.getByLabel("Email", { exact: true }).fill("nia@example.com");
    await page.getByLabel("Password", { exact: true }).fill("a-long-password");
    await expect(page.getByText(/sent to an AI service/i)).toBeVisible();
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL(/\/verify-email\?email=nia%40example.com/);
    await page.getByLabel("Code from your email").fill("000000");
    await page.getByRole("button", { name: "Confirm email" }).click();
    await expect(page.getByText(/code isn't right/i)).toBeVisible();
    await page.getByLabel("Code from your email").fill(SAMPLE_CODE);
    await page.getByRole("button", { name: "Confirm email" }).click();

    await expect(page).toHaveURL(/\/library$/);
    await expect(page.getByRole("heading", { name: "Your library is empty" })).toBeVisible();
  });

  test("an email that is already used is explained beside the field", async ({ page }) => {
    await page.goto("/sign-up");
    await page.getByLabel("What should we call you?").fill("Sam");
    await page.getByLabel("Email", { exact: true }).fill(SAMPLE_EMAIL);
    await page.getByLabel("Password", { exact: true }).fill("a-long-password");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/may already exist/i)).toBeVisible();
    await expect(page).toHaveURL(/\/sign-up/);
  });

  test("a short password is refused before anything is sent", async ({ page }) => {
    await page.goto("/sign-up");
    await page.getByLabel("What should we call you?").fill("Nia");
    await page.getByLabel("Email", { exact: true }).fill("nia2@example.com");
    await page.getByLabel("Password", { exact: true }).fill("short");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Use at least 8 characters.")).toBeVisible();
  });
});

test("a forgotten password can be reset with the emailed code", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  // The sign-in screen has an Email field too: wait, or a slow browser types into the wrong one.
  await expect(page.getByRole("heading", { name: "Forgot your password?" })).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill(SAMPLE_EMAIL);
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByRole("link", { name: "I have my code" }).click();
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue(SAMPLE_EMAIL);
  await page.getByLabel("Code from your email").fill(SAMPLE_CODE);
  await page.getByLabel("New password").fill("a-brand-new-password");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page).toHaveURL(/\/sign-in/);

  await signInThroughScreen(page, SAMPLE_PASSWORD);
  await expect(page.locator('form [role="alert"]')).toContainText(/don't match/i);
  await signInThroughScreen(page, "a-brand-new-password");
  await expect(page).toHaveURL(/\/library$/);
});

test.describe("the account page", () => {
  test.beforeEach(async ({ page }) => {
    await signedIn(page);
    await page.goto("/account");
    await expect(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
  });

  test("shows usage in words and saves a new name", async ({ page }) => {
    await expect(page.getByText(/Questions today/)).toBeVisible();
    await expect(page.getByText(/of 1 GB/)).toBeVisible();
    await page.getByLabel("Your name").fill("Samira");
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByText("Name saved")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Your name")).toHaveValue("Samira");
  });

  test("downloads the data as a file", async ({ page }) => {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download my data" }).click();
    expect((await download).suggestedFilename()).toBe("knowledge-bank-export.json");
  });

  test("deleting the account needs DELETE typed, then removes the account", async ({ page }) => {
    await page.getByRole("button", { name: "Delete my account" }).click();
    const dialog = page.getByRole("dialog", { name: "Delete your account?" });
    const confirm = dialog.getByRole("button", { name: "Delete my account" });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel(/Type DELETE/).fill("delete");
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel(/Type DELETE/).fill("DELETE");
    await confirm.click();
    await expect(page).toHaveURL(/\/sign-up$/);

    await page.goto("/sign-in");
    await signInThroughScreen(page);
    await expect(page.locator('form [role="alert"]')).toContainText(/don't match/i);
  });

  test("has no accessibility violations", async ({ page }) => {
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });
});

for (const screen of [
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
]) {
  test(`${screen} has no accessibility violations and 44 px controls`, async ({ page }) => {
    await page.goto(screen);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);
    const targets = page.locator("main button:visible, main input:visible");
    const count = await targets.count();
    for (let index = 0; index < count; index += 1) {
      const box = await targets.nth(index).boundingBox();
      expect(box?.height ?? 0, `control ${index} on ${screen}`).toBeGreaterThanOrEqual(43.5);
    }
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test("the sign-in screens fit without sideways scrolling", async ({ page }) => {
    for (const screen of ["/sign-in", "/sign-up"]) {
      await page.goto(screen);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, screen).toBeLessThanOrEqual(0);
    }
  });
});
