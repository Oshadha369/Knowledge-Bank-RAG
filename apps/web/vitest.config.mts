import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
    // A component test that renders a chat can take close to 5 s on a busy machine (one took 4.7 s
    // in a normal run); the default limit then fails a correct test at random.
    testTimeout: 15_000,
    env: { NEXT_PUBLIC_API_BASE_URL: "http://localhost:3000/api/v1" },
  },
});
