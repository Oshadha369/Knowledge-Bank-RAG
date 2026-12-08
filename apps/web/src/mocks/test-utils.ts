import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { parse } from "yaml";
import { createApiClient } from "@/lib/api/client";
import { useInstantControls } from "./controls";
import { createMemoryPersistence } from "./db/persistence";
import { setPersistence } from "./db/store";
import { server } from "./server";
import { activeStreams } from "./stream";

export const BASE_URL = `${window.location.origin}/api/v1`;

// Vitest runs from apps/web.
const CONTRACT_PATH = resolve(process.cwd(), "../../contracts/openapi.yaml");

interface ResponseObject {
  $ref?: string;
  content?: Record<string, { schema?: unknown }>;
}
interface Operation {
  responses: Record<string, ResponseObject>;
}
type Contract = { paths: Record<string, Record<string, Operation>> } & Record<string, unknown>;

export const contract = parse(readFileSync(CONTRACT_PATH, "utf8")) as Contract;

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: "contract", ...contract });

function pointer(...parts: string[]): string {
  return parts.map((part) => part.replace(/~/g, "~0").replace(/\//g, "~1")).join("/");
}

function lookup(ref: string): ResponseObject {
  let node: unknown = contract;
  for (const part of ref.slice(2).split("/")) node = (node as Record<string, unknown>)[part];
  return node as ResponseObject;
}

/** Throws unless `body` is a documented answer for this operation. Used on every test response. */
export function assertMatchesContract(
  schemaPath: string,
  method: string,
  status: number,
  body: unknown,
): void {
  const operation = contract.paths[schemaPath]?.[method.toLowerCase()];
  if (!operation) throw new Error(`The contract has no ${method} ${schemaPath}`);
  // The contract says once that any endpoint may answer 429 or 5xx with the standard error body.
  const declared =
    operation.responses[String(status)] ??
    (status === 429 || status >= 500 ? { $ref: "#/components/responses/RateLimited" } : undefined);
  if (!declared)
    throw new Error(`The contract does not document status ${status} for ${method} ${schemaPath}`);
  // Shared responses live under components; the schema pointer must follow the reference.
  const location = declared.$ref
    ? declared.$ref.slice(2)
    : pointer("paths", schemaPath, method.toLowerCase(), "responses", String(status));
  const response = declared.$ref ? lookup(declared.$ref) : declared;
  if (!response.content?.["application/json"]?.schema) {
    if (body !== undefined && body !== null)
      throw new Error(`${method} ${schemaPath} ${status} should have no body`);
    return;
  }
  const validate = ajv.compile({ $ref: `contract#/${location}/content/application~1json/schema` });
  if (!validate(body)) {
    throw new Error(
      `${method} ${schemaPath} ${status} does not match the contract:
${ajv.errorsText(validate.errors)}
${JSON.stringify(body, null, 2)}`,
    );
  }
}

/**
 * Starts the mock API for a test file, with instant timing and empty storage for every test.
 * Returns an API client that checks every JSON response against the contract.
 */
export function setupMockApi() {
  const client = createApiClient(BASE_URL);
  client.use({
    async onResponse({ request, response, schemaPath }) {
      const isJson = response.headers.get("Content-Type")?.includes("application/json");
      const body = isJson ? ((await response.clone().json()) as unknown) : undefined;
      assertMatchesContract(schemaPath, request.method, response.status, body);
    },
  });

  beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
  beforeEach(() => {
    setPersistence(createMemoryPersistence());
    useInstantControls();
    activeStreams.clear();
  });
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());
  return client;
}
