import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
    },
  },
  {
    // Mock code stays inside src/mocks. The one door in is the provider that starts it.
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/mocks/**",
      "src/components/providers/app-providers.tsx",
      // Component tests run against the mock API, the same way the app does in mock mode.
      "src/**/*.test.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/mocks", "@/mocks/*", "**/mocks/*"],
              message: "Mock code must not leak into the app. Only app-providers.tsx may start it.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "public/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);
