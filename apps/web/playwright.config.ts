import { defineConfig, devices } from "@playwright/test";

const port = 3100;

/** Under automation, Firefox and WebKit draw PDF pages far more slowly than Chromium. */
const SLOWER = { timeout: 90_000, expect: { timeout: 20_000 } };

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  // Three browsers drawing PDF pages at once starve each other when anything else runs on the
  // machine (the Docker stack, a worker): timeouts at random. Two at a time is steady.
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://localhost:${port}`, trace: "on-first-retry" },
  // The engines behind Chrome and Edge, Firefox, and Safari (NFR-010).
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] }, ...SLOWER },
    { name: "webkit", use: { ...devices["Desktop Safari"] }, ...SLOWER },
  ],
  webServer: {
    command: `pnpm exec next start --port ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
