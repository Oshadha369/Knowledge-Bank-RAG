/** A failed sign-in step. The `code` picks the plain-language message (see error-messages.ts). */
export class AuthError extends Error {
  constructor(
    readonly code:
      | "invalid_credentials"
      | "email_not_verified"
      | "email_taken"
      | "invalid_code"
      | "auth_unavailable"
      | "google_cancelled",
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}
