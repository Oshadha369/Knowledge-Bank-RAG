import { ApiError, NETWORK_ERROR_MESSAGE } from "@/lib/api/client";
import { AuthError } from "@/lib/auth/errors";

// Plain-language text for every failure. Never shows status codes, request ids or technical words (CLAUDE.md section 7).
const MESSAGES: Record<string, string> = {
  network_error: NETWORK_ERROR_MESSAGE,
  validation_error: "Please check what you entered and try again.",
  unauthorized: "Please sign in to continue.",
  confirmation_required: "Type DELETE exactly as shown to confirm.",
  invalid_credentials: "That email and password don't match. Please try again.",
  email_not_verified: "Please confirm your email first. We sent you a code.",
  email_taken:
    "An account with this email may already exist. Try signing in, or reset your password.",
  invalid_code: "That code isn't right. Check it and try again.",
  auth_unavailable: "Signing in isn't available yet.",
  google_cancelled: "Google sign-in was cancelled.",
  shelf_not_found: "We couldn't find that shelf. It may have been removed.",
  document_not_found: "We couldn't find that book. It may have been removed.",
  chat_not_found: "We couldn't find that conversation. It may have been removed.",
  highlight_not_found: "We couldn't find that highlight. It may have been removed.",
  bookmark_not_found: "We couldn't find that bookmark. It may have been removed.",
  note_not_found: "We couldn't find that note. It may have been removed.",
  shelf_name_taken: "You already have a shelf with that name. Please choose another.",
  bookmark_exists: "This page is already bookmarked.",
  unsupported_file_type:
    "That kind of file isn't supported. Try a PDF, Word, Excel, PowerPoint, text or Markdown file.",
  file_too_large: "That file is too big. Please choose a smaller one.",
  upload_closed: "This upload has already finished.",
  upload_incomplete: "The upload didn't finish. Please try again.",
  document_not_ready: "This book is still being prepared. Please try again in a moment.",
  document_not_failed: "This book doesn't need another try.",
  message_not_regenerable: "That answer can't be written again.",
  quota_exceeded: "You've reached today's limit for questions. It resets tomorrow.",
  rate_limited: "You're going a little fast. Please wait a moment and try again.",
  provider_unavailable: "The assistant is taking a break. Please try again soon.",
  ai_limit_reached:
    'The AI allowance for today is used up, so the assistant can\'t answer until it resets. Open "AI usage" in the menu to see when.',
  internal_error: "Something went wrong on our side. Please try again.",
};

const FALLBACK = "Something went wrong. Please try again.";

export function friendlyMessage(error: unknown): string {
  if (error instanceof AuthError) return MESSAGES[error.code] ?? FALLBACK;
  if (error instanceof ApiError) {
    const known = MESSAGES[error.code];
    if (known) return known;
    if (error.status === 429) return MESSAGES.rate_limited ?? FALLBACK;
    if (error.status >= 500) return MESSAGES.internal_error ?? FALLBACK;
    return FALLBACK;
  }
  return FALLBACK;
}

/** Whether trying the same thing again could help; decides if an error view offers "Try again". */
export function isRetryable(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  if (error.status === 429 || error.status >= 500 || error.code === "network_error") return true;
  return error.code === "document_not_ready";
}
