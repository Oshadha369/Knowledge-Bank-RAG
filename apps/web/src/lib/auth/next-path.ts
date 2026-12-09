/** Where to go after signing in. Only a path inside this app is allowed, never another website. */
export function safeNextPath(value: string | null | undefined, fallback = "/library"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return fallback;
  }
  if (/^\/(sign-in|sign-up|forgot-password|reset-password|verify-email)(\/|\?|$)/.test(value)) {
    return fallback;
  }
  return value;
}
