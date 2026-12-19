import { HttpResponse, http, type HttpResponseResolver } from "msw";
import { beforeRequest } from "./controls";
import { ApiProblem, problems } from "./http-problem";

export const API_PREFIX = "/api/v1";

type Resolver = HttpResponseResolver;
export type ResolverInfo = Parameters<Resolver>[0];

function requestId(): string {
  return `req_${Math.random().toString(16).slice(2, 12)}`;
}

export function errorResponse(problem: ApiProblem): Response {
  return HttpResponse.json(
    {
      error: {
        code: problem.code,
        message: problem.message,
        request_id: requestId(),
        ...(problem.details ? { details: problem.details } : {}),
      },
    },
    { status: problem.status, headers: problem.headers },
  );
}

/** Adds the simulated delay and queued failures, and turns thrown ApiProblems into error responses. */
function wrap(resolver: Resolver): Resolver {
  return async (info) => {
    try {
      await beforeRequest(info.request.url);
      return await resolver(info);
    } catch (error) {
      if (error instanceof ApiProblem) return errorResponse(error);
      throw error;
    }
  };
}

/** Every route the mock serves, so a test can check it covers the whole contract. */
export const registeredRoutes: { method: string; path: string }[] = [];

function register(
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  resolver: Resolver,
) {
  registeredRoutes.push({ method, path: `${API_PREFIX}${path}` });
  return http[method](`${API_PREFIX}${path}`, wrap(resolver));
}

/** Handlers for `/api/v1/...`. Write paths the MSW way: `/shelves/:shelf_id`. */
export const route = {
  get: (path: string, resolver: Resolver) => register("get", path, resolver),
  post: (path: string, resolver: Resolver) => register("post", path, resolver),
  put: (path: string, resolver: Resolver) => register("put", path, resolver),
  patch: (path: string, resolver: Resolver) => register("patch", path, resolver),
  delete: (path: string, resolver: Resolver) => register("delete", path, resolver),
};

export function param(info: ResolverInfo, name: string): string {
  const value = info.params[name];
  return typeof value === "string" ? value : (value?.[0] ?? "");
}

export function noContent(): Response {
  return new HttpResponse(null, { status: 204 });
}

// ---- Reading and checking request data --------------------------------------------------

export type Body = Record<string, unknown>;

export async function readBody(request: Request): Promise<Body> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw problems.validation("The request was not valid JSON.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw problems.validation("The request body must be a JSON object.");
  }
  return value as Body;
}

function invalid(field: string, message: string): ApiProblem {
  return problems.validation(message, { field });
}

type TextRules = { min?: number; max: number };
export function text(body: Body, field: string, rules: TextRules & { required?: true }): string;
export function text(
  body: Body,
  field: string,
  rules: TextRules & { required: false },
): string | undefined;
export function text(
  body: Body,
  field: string,
  { min = 1, max, required = true }: TextRules & { required?: boolean },
): string | undefined {
  const value = body[field];
  if (value === undefined) {
    if (required) throw invalid(field, `Please fill in "${field}".`);
    return undefined;
  }
  if (typeof value !== "string") throw invalid(field, `"${field}" must be text.`);
  const trimmed = value.trim();
  if (trimmed.length < min) throw invalid(field, `"${field}" cannot be empty.`);
  if (trimmed.length > max)
    throw invalid(field, `"${field}" is too long (at most ${max} characters).`);
  return trimmed;
}

type IntegerRules = { min: number; max?: number };
export function integer(
  body: Body,
  field: string,
  rules: IntegerRules & { required?: true },
): number;
export function integer(
  body: Body,
  field: string,
  rules: IntegerRules & { required: false },
): number | undefined;
export function integer(
  body: Body,
  field: string,
  { min, max, required = true }: IntegerRules & { required?: boolean },
): number | undefined {
  const value = body[field];
  if (value === undefined) {
    if (required) throw invalid(field, `Please fill in "${field}".`);
    return undefined;
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    (max !== undefined && value > max)
  ) {
    throw invalid(
      field,
      `"${field}" must be a whole number from ${min}${max !== undefined ? ` to ${max}` : " up"}.`,
    );
  }
  return value;
}

export function oneOf<T extends string>(
  body: Body,
  field: string,
  allowed: readonly T[],
  required: true,
): T;
export function oneOf<T extends string>(
  body: Body,
  field: string,
  allowed: readonly T[],
  required?: false,
): T | undefined;
export function oneOf<T extends string>(
  body: Body,
  field: string,
  allowed: readonly T[],
  required = false,
): T | undefined {
  const value = body[field];
  if (value === undefined) {
    if (required) throw invalid(field, `Please fill in "${field}".`);
    return undefined;
  }
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw invalid(field, `"${field}" must be one of: ${allowed.join(", ")}.`);
  }
  return value as T;
}

export function uuid(body: Body, field: string, required?: true): string;
export function uuid(body: Body, field: string, required: false): string | undefined;
export function uuid(body: Body, field: string, required = true): string | undefined {
  const value = required
    ? text(body, field, { max: 64 })
    : text(body, field, { max: 64, required: false });
  if (value !== undefined && !/^[0-9a-f-]{36}$/i.test(value))
    throw invalid(field, `"${field}" is not a valid id.`);
  return value;
}

export function uuidList(body: Body, field: string, max: number): string[] {
  const value = body[field];
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) {
    throw invalid(field, `"${field}" must be a list of up to ${max} ids.`);
  }
  return value.map((item) => {
    if (typeof item !== "string" || !/^[0-9a-f-]{36}$/i.test(item))
      throw invalid(field, `"${field}" contains an invalid id.`);
    return item;
  });
}

// ---- Pagination ---------------------------------------------------------------------------

/** Cursor pagination over a list the mock holds in memory. The cursor is just an offset. */
export function paginate<T>(
  items: readonly T[],
  url: URL,
): { items: T[]; next_cursor: string | null } {
  const rawLimit = url.searchParams.get("limit");
  const limit = rawLimit === null ? 50 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw problems.validation('"limit" must be a whole number from 1 to 100.', { field: "limit" });
  }
  const cursor = url.searchParams.get("cursor");
  let offset = 0;
  if (cursor !== null) {
    offset = Number(safeAtob(cursor));
    if (!Number.isInteger(offset) || offset < 0) {
      throw problems.validation('"cursor" is not valid.', { field: "cursor" });
    }
  }
  const page = items.slice(offset, offset + limit);
  const next = offset + limit < items.length ? btoa(String(offset + limit)) : null;
  return { items: page, next_cursor: next };
}

function safeAtob(value: string): string {
  try {
    return atob(value);
  } catch {
    return "NaN";
  }
}
