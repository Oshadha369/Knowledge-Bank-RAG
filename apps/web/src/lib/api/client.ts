import type { paths } from "@knowledge-bank/api-types";
import { getAccessToken, useSession } from "@/lib/auth/session-store";
import createClient from "openapi-fetch";
import { env } from "@/lib/env";
import type { ErrorResponse } from "./types";

/** An error answer from the API, or a failure to reach it (`status` 0). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId: string | null = null,
    readonly details: Record<string, unknown> | undefined = undefined,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const NETWORK_ERROR_MESSAGE =
  "We couldn't reach the server. Check your connection and try again.";

function isErrorResponse(value: unknown): value is ErrorResponse {
  if (typeof value !== "object" || value === null || !("error" in value)) return false;
  const error = (value as { error: unknown }).error;
  return typeof error === "object" && error !== null && "code" in error && "message" in error;
}

function retryAfter(response: Response): number | null {
  const value = Number(response.headers.get("Retry-After"));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Builds an ApiError from a failed response and its (possibly missing) JSON body. */
export function toApiError(response: Response, body: unknown): ApiError {
  if (isErrorResponse(body)) {
    const { code, message, request_id, details } = body.error;
    return new ApiError(response.status, code, message, request_id, details, retryAfter(response));
  }
  return new ApiError(
    response.status,
    "unknown_error",
    "Something went wrong. Please try again.",
    null,
    undefined,
    retryAfter(response),
  );
}

/** Adds the sign-in to a request. The token goes in a header, never in the address. */
export function authorize(headers: Headers): void {
  const token = getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
}

/** The server no longer accepts this session: sign out here, so every screen sends the person back. */
export function checkSession(response: Response): void {
  if (response.status === 401) useSession.getState().expire();
}

export function createApiClient(baseUrl: string) {
  // Look fetch up on every call so MSW can replace it after this client was created.
  const client = createClient<paths>({
    baseUrl,
    fetch: (request) => globalThis.fetch(request),
  });
  client.use({
    onRequest({ request }) {
      authorize(request.headers);
      return request;
    },
    onResponse({ response }) {
      checkSession(response);
      return response;
    },
  });
  return client;
}

export type ApiClient = ReturnType<typeof createApiClient>;

export const apiClient: ApiClient = createApiClient(env.NEXT_PUBLIC_API_BASE_URL);

interface Result<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/** Returns the data of a call, or throws an ApiError. Use it in every query and mutation. */
export async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await call;
  } catch (error) {
    // fetch rejects with a TypeError when the network fails; anything else is a bug to surface.
    if (error instanceof TypeError) throw new ApiError(0, "network_error", NETWORK_ERROR_MESSAGE);
    throw error;
  }
  if (!result.response.ok) throw toApiError(result.response, result.error);
  return result.data as T;
}
