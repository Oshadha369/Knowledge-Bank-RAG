/** A failure a mock handler wants to report as an API error response. */
export class ApiProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiProblem";
  }
}

export const problems = {
  notFound: (code: string, what: string) =>
    new ApiProblem(404, code, `We could not find that ${what}.`),
  validation: (message: string, details?: Record<string, unknown>) =>
    new ApiProblem(422, "validation_error", message, details),
  conflict: (code: string, message: string) => new ApiProblem(409, code, message),
  quota: (message: string) => new ApiProblem(403, "quota_exceeded", message),
};
