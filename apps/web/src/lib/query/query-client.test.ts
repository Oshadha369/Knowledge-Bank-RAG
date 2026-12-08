import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/client";
import { makeQueryClient, shouldRetry } from "./query-client";

describe("shouldRetry", () => {
  it("never retries a client error", () => {
    expect(shouldRetry(0, new ApiError(404, "document_not_found", "x"))).toBe(false);
    expect(shouldRetry(0, new ApiError(429, "rate_limited", "x"))).toBe(false);
  });

  it("retries network and server failures twice", () => {
    for (const error of [
      new ApiError(0, "network_error", "x"),
      new ApiError(503, "provider_unavailable", "x"),
      new Error("boom"),
    ]) {
      expect(shouldRetry(0, error)).toBe(true);
      expect(shouldRetry(1, error)).toBe(true);
      expect(shouldRetry(2, error)).toBe(false);
    }
  });

  it("does not retry mutations and does not refetch on focus", () => {
    const options = makeQueryClient().getDefaultOptions();
    expect(options.mutations?.retry).toBe(false);
    expect(options.queries?.refetchOnWindowFocus).toBe(false);
  });
});
