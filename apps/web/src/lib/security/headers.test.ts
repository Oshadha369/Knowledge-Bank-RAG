import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, hostedBuildProblems, securityHeaders } from "./headers";

const production = {
  nodeEnv: "production",
  apiBaseUrl: "https://api.example.com/api/v1",
  supabaseUrl: "https://abc.supabase.co",
};

describe("content security policy", () => {
  it("allows only the API, the sign-in service and the file store to be called", () => {
    const policy = contentSecurityPolicy(production);
    expect(policy).toContain(
      "connect-src 'self' https://api.example.com https://abc.supabase.co https://*.r2.cloudflarestorage.com",
    );
  });

  it("refuses framing, plug-ins and a changed base address", () => {
    const policy = contentSecurityPolicy(production);
    for (const rule of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'"]) {
      expect(policy).toContain(rule);
    }
  });

  it("allows no eval or local servers in production", () => {
    const policy = contentSecurityPolicy(production);
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toContain("localhost");
  });

  it("opens only what the dev server needs while developing", () => {
    const policy = contentSecurityPolicy({ ...production, nodeEnv: "development" });
    expect(policy).toContain("'unsafe-eval'");
    expect(policy).toContain("ws:");
  });

  it("copes with a relative API address and a missing sign-in address", () => {
    const policy = contentSecurityPolicy({
      nodeEnv: "production",
      apiBaseUrl: "/api/v1",
      supabaseUrl: undefined,
    });
    expect(policy).toContain("connect-src 'self' https://*.r2.cloudflarestorage.com;");
  });

  it("ignores an address that is not http or https", () => {
    const policy = contentSecurityPolicy({ ...production, apiBaseUrl: "javascript:alert(1)" });
    expect(policy).not.toContain("javascript");
  });
});

describe("security headers", () => {
  it("includes the policy and the standard protections", () => {
    const names = securityHeaders(production).map((header) => header.key);
    expect(names).toEqual(
      expect.arrayContaining([
        "Content-Security-Policy",
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
        "Permissions-Policy",
        "Strict-Transport-Security",
      ]),
    );
  });
});

describe("hosted build checks", () => {
  const hosted = {
    onVercel: true,
    apiMode: "real",
    apiBaseUrl: "https://api.example.com/api/v1",
    supabaseUrl: "https://abc.supabase.co",
    supabaseKey: "key",
  };

  it("lets a local build be anything", () => {
    expect(hostedBuildProblems({ ...hosted, onVercel: false, apiMode: undefined })).toEqual([]);
  });

  it("stops a hosted build with no API mode, which would silently show sample data", () => {
    expect(hostedBuildProblems({ ...hosted, apiMode: undefined })).toHaveLength(1);
  });

  it("allows a hosted build that asks for sample mode on purpose", () => {
    expect(hostedBuildProblems({ ...hosted, apiMode: "mock" })).toEqual([]);
  });

  it("accepts a complete real-mode build", () => {
    expect(hostedBuildProblems(hosted)).toEqual([]);
  });

  it("names every missing real-mode setting", () => {
    const problems = hostedBuildProblems({
      ...hosted,
      apiBaseUrl: "http://insecure",
      supabaseUrl: undefined,
      supabaseKey: undefined,
    });
    expect(problems).toHaveLength(3);
  });
});
