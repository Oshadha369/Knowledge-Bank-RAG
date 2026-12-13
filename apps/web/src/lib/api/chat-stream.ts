import { z } from "zod";
import { SseParser } from "@/lib/sse/parser";
import { env } from "@/lib/env";
import { ApiError, authorize, checkSession, NETWORK_ERROR_MESSAGE, toApiError } from "./client";
import type {
  Citation,
  DoneEvent,
  ErrorEvent,
  MessageCreate,
  StartEvent,
  TokenEvent,
} from "./types";

// Runtime checks for what arrives over the wire. `satisfies` makes the compiler fail if one of
// these drifts from the contract types.
const startSchema = z.object({
  message_id: z.string(),
  user_message_id: z.string(),
}) satisfies z.ZodType<StartEvent>;

const tokenSchema = z.object({ text: z.string() }) satisfies z.ZodType<TokenEvent>;

const citationSchema = z.object({
  index: z.number().int().min(1),
  document_id: z.string(),
  document_name: z.string(),
  document_available: z.boolean(),
  page: z.number().int().min(1),
  quote: z.string().nullable(),
}) satisfies z.ZodType<Citation>;

const doneSchema = z.object({
  message_id: z.string(),
  tokens_in: z.number().int().min(0),
  tokens_out: z.number().int().min(0),
  incomplete: z.boolean(),
}) satisfies z.ZodType<DoneEvent>;

const errorSchema = z.object({
  code: z.string(),
  message: z.string(),
}) satisfies z.ZodType<ErrorEvent>;

export type ChatStreamEvent =
  | { type: "start"; data: StartEvent }
  | { type: "token"; data: TokenEvent }
  | { type: "citation"; data: Citation }
  | { type: "done"; data: DoneEvent }
  | { type: "error"; data: ErrorEvent };

/** The stream ended before `done` or `error`: the connection dropped. */
export class StreamInterruptedError extends Error {
  constructor() {
    super("The answer was interrupted. Please try again.");
    this.name = "StreamInterruptedError";
  }
}

/** The server sent an event the contract does not allow. */
export class StreamProtocolError extends Error {
  constructor(eventName: string) {
    super(`The server sent an invalid "${eventName}" event.`);
    this.name = "StreamProtocolError";
  }
}

const schemas = {
  start: startSchema,
  token: tokenSchema,
  citation: citationSchema,
  done: doneSchema,
  error: errorSchema,
} as const;

function parseEvent(name: string, data: string): ChatStreamEvent | null {
  if (!(name in schemas)) return null; // Unknown events are ignored so the server can add new ones.
  const key = name as keyof typeof schemas;
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    throw new StreamProtocolError(name);
  }
  const parsed = schemas[key].safeParse(json);
  if (!parsed.success) throw new StreamProtocolError(name);
  return { type: key, data: parsed.data } as ChatStreamEvent;
}

/**
 * Turns the body of an answer stream into typed events. Ends after `done` or `error`.
 * Throws StreamInterruptedError if the body ends first, and StreamProtocolError on a malformed
 * event. A caller that aborts the request sees the browser's AbortError.
 */
export async function* readChatEvents(response: Response): AsyncGenerator<ChatStreamEvent> {
  if (!response.body) throw new StreamInterruptedError();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new StreamInterruptedError();
      for (const message of parser.feed(decoder.decode(value, { stream: true }))) {
        const event = parseEvent(message.event, message.data);
        if (!event) continue;
        yield event;
        if (event.type === "done" || event.type === "error") return;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

interface StreamOptions {
  signal?: AbortSignal;
  baseUrl?: string;
}

async function openStream(
  path: string,
  body: unknown,
  { signal, baseUrl = env.NEXT_PUBLIC_API_BASE_URL }: StreamOptions,
): Promise<AsyncGenerator<ChatStreamEvent>> {
  // Not sent through apiClient, which cannot hand over a stream, so the sign-in is added here.
  const headers = new Headers({ Accept: "text/event-stream", "Content-Type": "application/json" });
  authorize(headers);
  let response: Response;
  try {
    response = await globalThis.fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error instanceof TypeError) throw new ApiError(0, "network_error", NETWORK_ERROR_MESSAGE);
    throw error; // Includes the AbortError of a stopped request.
  }
  checkSession(response);
  if (!response.ok) {
    const json: unknown = await response.json().catch(() => undefined);
    throw toApiError(response, json);
  }
  return readChatEvents(response);
}

/** Asks a question. Failures before streaming starts (quota, rate limit...) throw an ApiError. */
export function askQuestion(chatId: string, body: MessageCreate, options: StreamOptions = {}) {
  return openStream(`/chats/${chatId}/messages`, body, options);
}

/** Replaces the last answer of a chat with a new one. */
export function regenerateAnswer(chatId: string, messageId: string, options: StreamOptions = {}) {
  return openStream(`/chats/${chatId}/messages/${messageId}/regenerate`, undefined, options);
}
