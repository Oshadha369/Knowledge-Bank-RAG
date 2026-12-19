// A browser removes tabs and line breaks from an address, which can turn a path into "//another.site".
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/** Where to go after signing in. Only a path inside this app is allowed, never another website. */
export function safeNextPath(value: string | null | undefined, fallback = "/library"): string {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    CONTROL_CHARACTERS.test(value)
  ) {
    return fallback;
  }
  if (/^\/(sign-in|sign-up|forgot-password|reset-password|verify-email)(\/|\?|$)/.test(value)) {
    return fallback;
  }
  return value;
}
