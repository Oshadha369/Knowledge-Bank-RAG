import { z } from "zod";

const envSchema = z.object({
  /** "mock": MSW answers every API call. "real": call the backend (not available yet). */
  NEXT_PUBLIC_API_MODE: z.enum(["mock", "real"]).default("mock"),
  NEXT_PUBLIC_API_BASE_URL: z.string().min(1).default("/api/v1"),
});

// Next.js only inlines NEXT_PUBLIC_ variables that are written out in full, so read each one by name.
export const env = envSchema.parse({
  NEXT_PUBLIC_API_MODE: process.env.NEXT_PUBLIC_API_MODE || undefined,
  NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL || undefined,
});

export const isMockMode = env.NEXT_PUBLIC_API_MODE === "mock";
