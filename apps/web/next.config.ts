import type { NextConfig } from "next";
import { hostedBuildProblems, securityHeaders } from "./src/lib/security/headers";

const problems = hostedBuildProblems({
  onVercel: process.env.VERCEL === "1",
  apiMode: process.env.NEXT_PUBLIC_API_MODE,
  apiBaseUrl: process.env.NEXT_PUBLIC_API_BASE_URL,
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  supabaseKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
});
if (problems.length > 0) {
  throw new Error(`The build settings are wrong:\n- ${problems.join("\n- ")}`);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders({
          nodeEnv: process.env.NODE_ENV,
          apiBaseUrl: process.env.NEXT_PUBLIC_API_BASE_URL,
          supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
        }),
      },
    ];
  },
  turbopack: {
    resolveAlias: {
      // `msw/browser` has no Node build. The mock only ever starts in the browser, so the server
      // copy of the app gets an empty module instead of failing to resolve it.
      "msw/browser": { browser: "msw/browser", default: "./src/mocks/empty.ts" },
    },
  },
};

export default nextConfig;
