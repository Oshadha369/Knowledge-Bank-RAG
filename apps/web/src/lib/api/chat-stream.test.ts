import { afterEach, describe, expect, it, vi } from "vitest";
import { useSession } from "@/lib/auth/session-store";
import {
  askQuestion,
  readChatEvents,
  regenerateAnswer,
  StreamInterruptedError,
  StreamProtocolError,
  type ChatStreamEvent,
} from "./chat-stream";

const encoder = new TextEncoder();
const ID = "00000000-0000-4000-8000-000000000001";
const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
const START = event("start", { message_id: ID, user_message_id: ID });
const DONE = event("done", { message_id: ID, tokens_in: 1, tokens_out: 2, incomplete: false });

/** A response whose body arrives in the given pieces, as bytes. */
function responseOf(...chunks: (string | Uint8Array)[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks)
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      controller.close();
    },
  });
  return new Response(body);
}

async function collect(response: Response): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  for await (const item of readChatEvents(response)) events.push(item);
  return events;
}

describe("readChatEvents", () => {
  it("yields typed events in order and stops after done", async () => {
    const events = await collect(responseOf(START, event("token", { text: "Hi" }), DONE));
    expect(events.map((e) => e.type)).toEqual(["start", "token", "done"]);
    expect(events[1]).toEqual({ type: "token", data: { text: "Hi" } });
  });

  it("handles events cut into arbitrary pieces", async () => {
    const all = encoder.encode(START + event("token", { text: "Hello" }) + DONE);
    const pieces = [all.slice(0, 7), all.slice(7, 31), all.slice(31, 32), all.slice(32)];
    expect((await collect(responseOf(...pieces))).map((e) => e.type)).toEqual([
      "start",
      "token",
      "done",
    ]);
  });

  it("keeps a multi-byte character that is split between pieces", async () => {
    const bytes = encoder.encode(event("token", { text: "日本" }) + DONE);
    const cut = bytes.indexOf(0xe6) + 1; // inside the first character
    const events = await collect(responseOf(bytes.slice(0, cut), bytes.slice(cut)));
    expect(events[0]).toEqual({ type: "token", data: { text: "日本" } });
  });

  it("stops after an error event", async () => {
    const events = await collect(
      responseOf(
        START,
        event("error", { code: "provider_unavailable", message: "Try again." }),
        event("token", { text: "ignored" }),
      ),
    );
    expect(events.at(-1)).toEqual({
      type: "error",
      data: { code: "provider_unavailable", message: "Try again." },
    });
    expect(events).toHaveLength(2);
  });

  it("validates citations", async () => {
    const citation = {
      index: 1,
      document_id: ID,
      document_name: "Notes",
      document_available: true,
      page: 2,
      quote: null,
    };
    const events = await collect(responseOf(START, event("citation", citation), DONE));
    expect(events[1]).toEqual({ type: "citation", data: citation });
  });

  it("ignores events it does not know", async () => {
    const events = await collect(responseOf(START, event("ping", {}), ": comment\n\n", DONE));
    expect(events.map((e) => e.type)).toEqual(["start", "done"]);
  });

  it("fails on data that is not JSON or does not fit the contract", async () => {
    await expect(collect(responseOf("event: token\ndata: not json\n\n"))).rejects.toBeInstanceOf(
      StreamProtocolError,
    );
    await expect(collect(responseOf(event("token", { text: 5 })))).rejects.toBeInstanceOf(
      StreamProtocolError,
    );
    await expect(collect(responseOf(event("done", { message_id: ID })))).rejects.toBeInstanceOf(
      StreamProtocolError,
    );
  });

  it("reports a stream that ends before done as interrupted", async () => {
    await expect(collect(responseOf(START, event("token", { text: "Hi" })))).rejects.toBeInstanceOf(
      StreamInterruptedError,
    );
    await expect(collect(responseOf())).rejects.toBeInstanceOf(StreamInterruptedError);
    await expect(collect(new Response(null))).rejects.toBeInstanceOf(StreamInterruptedError);
  });

  it("drops a half-written final event rather than guessing", async () => {
    await expect(
      collect(responseOf(START, 'event: done\ndata: {"message_id"')),
    ).rejects.toBeInstanceOf(StreamInterruptedError);
  });
});

describe("the sign-in of a question", () => {
  const session = { userId: "a", email: "a@example.com", displayName: null, token: "secret-token" };
  afterEach(() => {
    vi.unstubAllGlobals();
    useSession.getState().clear();
  });

  const stubFetch = (response: () => Response) => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(response()));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };
  const sentHeaders = (fetch: ReturnType<typeof stubFetch>) =>
    new Headers(fetch.mock.calls[0]?.[1]?.headers);

  it.each([
    ["a new question", () => askQuestion(ID, { content: "Why?" }, { baseUrl: "http://api.test" })],
    ["a new answer", () => regenerateAnswer(ID, ID, { baseUrl: "http://api.test" })],
  ])("sends the token with %s, never in the address", async (_name, ask) => {
    useSession.getState().setSession(session);
    const fetch = stubFetch(() => responseOf(START, DONE));
    await ask();
    expect(sentHeaders(fetch).get("Authorization")).toBe("Bearer secret-token");
    expect(fetch.mock.calls[0]?.[0]).not.toContain("secret-token");
  });

  it("ends the session when the server no longer accepts it", async () => {
    useSession.getState().setSession(session);
    stubFetch(() =>
      Response.json(
        { error: { code: "unauthorized", message: "Sign in again.", request_id: "r" } },
        { status: 401 },
      ),
    );
    await expect(
      askQuestion(ID, { content: "Why?" }, { baseUrl: "http://api.test" }),
    ).rejects.toMatchObject({ status: 401 });
    expect(useSession.getState().status).toBe("expired");
  });
});
