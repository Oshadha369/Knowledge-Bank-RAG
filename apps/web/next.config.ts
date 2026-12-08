import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  turbopack: {
    resolveAlias: {
      // `msw/browser` has no Node build. The mock only ever starts in the browser, so the server
      // copy of the app gets an empty module instead of failing to resolve it.
      "msw/browser": { browser: "msw/browser", default: "./src/mocks/empty.ts" },
    },
  },
};

export default nextConfig;
