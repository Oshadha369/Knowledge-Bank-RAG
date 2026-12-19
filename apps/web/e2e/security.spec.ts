import { expect, signedIn, test } from "./support";

const BIOLOGY_BOOK = "/documents/00000000-0000-4000-8000-000000000020";

test("every page carries the security headers", async ({ page }) => {
  const response = await page.goto("/");
  const headers = response?.headers() ?? {};
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["strict-transport-security"]).toContain("max-age=");
  const policy = headers["content-security-policy"] ?? "";
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).not.toContain("unsafe-eval");
});

test("the policy blocks nothing the app needs: library, reader and assistant", async ({ page }) => {
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) blocked.push(message.text());
  });
  page.on("pageerror", (error) => {
    if (/content security policy/i.test(error.message)) blocked.push(error.message);
  });

  await signedIn(page);
  await page.goto("/library");
  await expect(page.getByRole("heading", { name: /library/i }).first()).toBeVisible();
  await page.goto(BIOLOGY_BOOK);
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });

  expect(blocked).toEqual([]);
});
