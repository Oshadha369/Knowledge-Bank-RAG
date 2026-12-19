/**
 * Security headers for every page (audit finding H-1) and the build-time checks that stop a
 * production build from shipping with the wrong settings (audit finding M-2).
 *
 * This file is read by `next.config.ts` before the app is built, so it imports nothing from the app.
 */

export interface SecurityInputs {
  /** `process.env.NODE_ENV`: the strict policy applies to production builds only. */
  nodeEnv: string | undefined;
  apiBaseUrl: string | undefined;
  supabaseUrl: string | undefined;
}

export interface Header {
  key: string;
  value: string;
}

/** Cloudflare R2 serves signed upload and download links from this family of addresses. */
const FILE_STORE_ORIGINS = ["https://*.r2.cloudflarestorage.com"];

function originOf(address: string | undefined): string | null {
  if (!address) return null;
  try {
    const url = new URL(address);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null; // a relative address such as /api/v1 is the page's own origin, already allowed
  }
}

/**
 * The Content-Security-Policy. Scripts keep 'unsafe-inline' because Next.js writes small inline
 * scripts into each page; a per-request nonce would make every page render on demand, which this
 * app does not do (DESIGN.md D-66). Everything else is closed: no plug-ins, no framing, forms
 * and links to the page's own address only, and the browser may talk only to the API, the
 * sign-in service and the file store.
 */
export function contentSecurityPolicy(input: SecurityInputs): string {
  const connect = [
    "'self'",
    originOf(input.apiBaseUrl),
    originOf(input.supabaseUrl),
    ...FILE_STORE_ORIGINS,
  ].filter((origin): origin is string => origin !== null);
  const development = input.nodeEnv !== "production";
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(development ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'", "data:"],
    "connect-src": [...new Set(connect), ...(development ? ["ws:", "http://localhost:*"] : [])],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}

export function securityHeaders(input: SecurityInputs): Header[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(input) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
    { key: "Strict-Transport-Security", value: "max-age=63072000" },
  ];
}

export interface BuildEnvironment {
  onVercel: boolean;
  apiMode: string | undefined;
  apiBaseUrl: string | undefined;
  supabaseUrl: string | undefined;
  supabaseKey: string | undefined;
}

/**
 * Problems that would make a hosted build wrong without any error: the app falls back to its
 * sample mode when `NEXT_PUBLIC_API_MODE` is missing. An empty list means the build may go on.
 */
export function hostedBuildProblems(env: BuildEnvironment): string[] {
  if (!env.onVercel) return [];
  if (!env.apiMode) {
    return [
      "NEXT_PUBLIC_API_MODE is not set. Set it to 'real' (or 'mock' on purpose); without it the hosted app would show sample data.",
    ];
  }
  if (env.apiMode !== "real") return [];
  const problems: string[] = [];
  if (!env.apiBaseUrl || !/^https:\/\//.test(env.apiBaseUrl)) {
    problems.push("NEXT_PUBLIC_API_BASE_URL must be the API's https address, ending in /api/v1.");
  }
  if (!env.supabaseUrl) problems.push("NEXT_PUBLIC_SUPABASE_URL is not set.");
  if (!env.supabaseKey) problems.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set.");
  return problems;
}
