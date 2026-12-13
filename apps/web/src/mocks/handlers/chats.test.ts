import { describe, expect, it } from "vitest";
import { ApiError, unwrap } from "@/lib/api/client";
import {
  askQuestion,
  regenerateAnswer,
  StreamInterruptedError,
  type ChatStreamEvent,
} from "@/lib/api/chat-stream";
import { controls } from "../controls";
import { SEED } from "../db/seed";
import { getDb } from "../db/store";
import { BASE_URL, setupMockApi } from "../test-utils";

const api = setupMockApi();
const options = { baseUrl: BASE_URL };
const chatPath = (chat_id: string) => ({ params: { path: { chat_id } } });

async function newChat() {
  return unwrap(api.POST("/chats", { body: {} }));
}

async function collect(stream: AsyncGenerator<ChatStreamEvent>): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

async function ask(chatId: string, content: string, mentioned: string[] = []) {
  return collect(
    await askQuestion(chatId, { content, mentioned_document_ids: mentioned }, options),
  );
}

const text = (events: ChatStreamEvent[]) =>
  events
    .flatMap((e) => (e.type === "token" ? [e.data.text] : []))
    .join("")
    .trim();
const citations = (events: ChatStreamEvent[]) =>
  events.flatMap((e) => (e.type === "citation" ? [e.data] : []));

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe("chat list", () => {
  it("lists seeded chats, most recent first", async () => {
    const page = await unwrap(api.GET("/chats"));
    expect(page.items.map((c) => c.title)).toEqual(["Economics revision", "Osmosis questions"]);
  });

  it("creates, renames and deletes a chat with its messages", async () => {
    const chat = await newChat();
    expect(chat.title).toBe("New chat");
    const renamed = await unwrap(
      api.PATCH("/chats/{chat_id}", { ...chatPath(chat.id), body: { title: "Exam prep" } }),
    );
    expect(renamed.title).toBe("Exam prep");

    await unwrap(api.DELETE("/chats/{chat_id}", chatPath(SEED.chats.osmosis)));
    const page = await unwrap(api.GET("/chats"));
    expect(page.items.map((c) => c.id)).not.toContain(SEED.chats.osmosis);
    expect((await getDb()).messages.some((m) => m.chat_id === SEED.chats.osmosis)).toBe(false);
    const error = await failure(
      unwrap(api.GET("/chats/{chat_id}/messages", chatPath(SEED.chats.osmosis))),
    );
    expect(error).toMatchObject({ status: 404, code: "chat_not_found" });
  });

  it("returns the seeded history with citations", async () => {
    const page = await unwrap(api.GET("/chats/{chat_id}/messages", chatPath(SEED.chats.osmosis)));
    expect(page.items.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(page.items[1]?.citations[0]).toMatchObject({
      index: 1,
      page: 2,
      document_available: true,
    });
  });
});

describe("asking a question", () => {
  it("streams start, tokens, a citation and done, then saves both messages", async () => {
    const chat = await newChat();
    const events = await ask(chat.id, "What is osmosis?", [SEED.documents.cellBiology]);

    const types = events.map((e) => e.type);
    expect(types[0]).toBe("start");
    expect(types.at(-1)).toBe("done");
    expect(types.filter((t) => t === "citation")).toHaveLength(1);
    expect(types).not.toContain("error");
    expect(text(events)).toContain("Osmosis is the movement of water");

    const start = events[0];
    const done = events.at(-1);
    if (start?.type !== "start" || done?.type !== "done") throw new Error("unexpected events");
    expect(done.data).toMatchObject({ message_id: start.data.message_id, incomplete: false });
    expect(done.data.tokens_out).toBeGreaterThan(0);

    const saved = await unwrap(api.GET("/chats/{chat_id}/messages", chatPath(chat.id)));
    expect(saved.items.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(saved.items[0]).toMatchObject({
      id: start.data.user_message_id,
      mentioned_document_ids: [SEED.documents.cellBiology],
    });
    expect(saved.items[1]).toMatchObject({ id: start.data.message_id, incomplete: false });
    expect(saved.items[1]?.content).toBe(text(events));
    expect(saved.items[1]?.citations).toHaveLength(1);
  });

  it("titles a new chat from its first question only", async () => {
    const chat = await newChat();
    await ask(chat.id, "What is osmosis?", [SEED.documents.cellBiology]);
    await ask(chat.id, "And diffusion?", [SEED.documents.cellBiology]);
    const page = await unwrap(api.GET("/chats"));
    expect(page.items.find((c) => c.id === chat.id)?.title).toBe("What is osmosis?");
  });

  it("only cites the documents that were mentioned", async () => {
    const chat = await newChat();
    const events = await ask(chat.id, "Compare the two definitions of osmosis", [
      SEED.documents.cellBiology,
      SEED.documents.cellSlides,
    ]);
    expect(
      citations(events)
        .map((c) => c.document_id)
        .sort(),
    ).toEqual([SEED.documents.cellBiology, SEED.documents.cellSlides].sort());
    expect(citations(events).map((c) => c.index)).toEqual([1, 2]);

    const other = await ask(chat.id, "What is osmosis?", [SEED.documents.microeconomics]);
    expect(citations(other)).toEqual([]);
    expect(text(other)).toContain("couldn't find");
  });

  it("searches the whole library when nothing is mentioned, or just one shelf", async () => {
    const chat = await newChat();
    const library = await ask(chat.id, "How are market prices decided?");
    expect(citations(library).map((c) => c.document_id)).toEqual([SEED.documents.microeconomics]);

    const onShelf = await collect(
      await askQuestion(
        chat.id,
        { content: "What is osmosis?", shelf_id: SEED.shelves.economics },
        options,
      ),
    );
    expect(citations(onShelf)).toEqual([]);
  });

  it("tells the user when a mentioned book is still being prepared", async () => {
    const chat = await newChat();
    const events = await ask(chat.id, "What is supply?", [SEED.documents.economicsChapter]);
    expect(text(events)).toContain("isn't ready");
    expect(citations(events)).toEqual([]);
  });

  it("says it cannot find an answer when asked to", async () => {
    const chat = await newChat();
    const events = await ask(chat.id, "What is osmosis? [[notfound]]", [
      SEED.documents.cellBiology,
    ]);
    expect(text(events)).toContain("couldn't find the answer");
    expect(citations(events)).toEqual([]);
  });

  it("validates the request", async () => {
    const chat = await newChat();
    const empty = await failure(askQuestion(chat.id, { content: "  " }, options));
    expect(empty).toMatchObject({ status: 422, code: "validation_error" });
    const missingDoc = await failure(
      askQuestion(
        chat.id,
        { content: "hi", mentioned_document_ids: ["00000000-0000-4000-8000-0000000000ff"] },
        options,
      ),
    );
    expect(missingDoc).toMatchObject({ status: 404, code: "document_not_found" });
    const badId = await failure(
      askQuestion(chat.id, { content: "hi", mentioned_document_ids: ["nope"] }, options),
    );
    expect(badId.status).toBe(422);
    const noChat = await failure(
      askQuestion("00000000-0000-4000-8000-0000000000ff", { content: "hi" }, options),
    );
    expect(noChat).toMatchObject({ status: 404, code: "chat_not_found" });
  });
});

describe("things that go wrong", () => {
  it.each([
    ["ends with an error event", "[[error]]"],
    ["drops before done", "[[disconnect]]"],
  ])(
    "keeps what was written when the answer %s, so it can be written again",
    async (_n, marker) => {
      const chat = await newChat();
      const question = `What is osmosis? ${marker}`;
      await ask(chat.id, question, [SEED.documents.cellBiology]).catch((error: unknown) => {
        expect(error).toBeInstanceOf(StreamInterruptedError);
      });
      const saved = await unwrap(api.GET("/chats/{chat_id}/messages", chatPath(chat.id)));
      expect(saved.items.map((m) => m.role)).toEqual(["user", "assistant"]);
      const answer = saved.items[1];
      expect(answer?.incomplete).toBe(true);
      expect(answer?.content).not.toBe("");

      const again = await regenerateAnswer(chat.id, answer?.id ?? "", options);
      expect((await again.next()).value).toMatchObject({ type: "start" });
      await again.return(undefined);
    },
  );

  it("ends a failed answer with an error event and no done", async () => {
    const chat = await newChat();
    const events = await ask(chat.id, "What is osmosis? [[error]]", [SEED.documents.cellBiology]);
    expect(events.at(-1)).toMatchObject({ type: "error", data: { code: "provider_unavailable" } });
    expect(events.some((e) => e.type === "done")).toBe(false);
  });

  it("lets the client notice a connection that drops before done", async () => {
    const chat = await newChat();
    await expect(
      ask(chat.id, "What is osmosis? [[disconnect]]", [SEED.documents.cellBiology]),
    ).rejects.toBeInstanceOf(StreamInterruptedError);
  });

  it("answers quota and rate limit problems as ordinary errors before streaming", async () => {
    const chat = await newChat();
    const quota = await failure(askQuestion(chat.id, { content: "hi [[quota]]" }, options));
    expect(quota).toMatchObject({ status: 403, code: "quota_exceeded" });
    const limited = await failure(askQuestion(chat.id, { content: "hi [[ratelimit]]" }, options));
    expect(limited).toMatchObject({ status: 429, code: "rate_limited", retryAfterSeconds: 30 });
  });

  it("enforces the daily question limit and counts questions in the profile", async () => {
    const chat = await newChat();
    await ask(chat.id, "What is osmosis?", [SEED.documents.cellBiology]);
    expect((await unwrap(api.GET("/me"))).questions_today).toBe(1);

    const db = await getDb();
    db.questionTimes = Array.from({ length: 100 }, () => new Date().toISOString());
    const error = await failure(askQuestion(chat.id, { content: "one more" }, options));
    expect(error).toMatchObject({ status: 403, code: "quota_exceeded" });
  });

  it("does not save the message of a refused question", async () => {
    const chat = await newChat();
    await failure(askQuestion(chat.id, { content: "hi [[quota]]" }, options));
    const saved = await unwrap(api.GET("/chats/{chat_id}/messages", chatPath(chat.id)));
    expect(saved.items).toEqual([]);
  });
});

describe("stopping and regenerating", () => {
  it("stops an answer, keeps what was written and marks it incomplete", async () => {
    controls.tokenDelayMs = 5;
    const chat = await newChat();
    const stream = await askQuestion(
      chat.id,
      { content: "Give me an overview", mentioned_document_ids: [SEED.documents.cellBiology] },
      options,
    );
    const events: ChatStreamEvent[] = [];
    for await (const event of stream) {
      events.push(event);
      if (event.type === "start") {
        await unwrap(
          api.POST("/chats/{chat_id}/messages/{message_id}/stop", {
            params: { path: { chat_id: chat.id, message_id: event.data.message_id } },
          }),
        );
      }
    }
    const done = events.at(-1);
    expect(done).toMatchObject({ type: "done", data: { incomplete: true } });
    const saved = await unwrap(api.GET("/chats/{chat_id}/messages", chatPath(chat.id)));
    expect(saved.items.at(-1)).toMatchObject({ role: "assistant", incomplete: true });
    expect(saved.items.at(-1)?.content.length).toBeLessThan(150);
  });

  it("accepts a stop for an answer that already finished", async () => {
    const chat = await newChat();
    const events = await ask(chat.id, "What is osmosis?", [SEED.documents.cellBiology]);
    const done = events.at(-1);
    if (done?.type !== "done") throw new Error("expected done");
    await expect(
      unwrap(
        api.POST("/chats/{chat_id}/messages/{message_id}/stop", {
          params: { path: { chat_id: chat.id, message_id: done.data.message_id } },
        }),
      ),
    ).resolves.toBeUndefined();
  });

  it("replaces the last answer with a new one that has the same citations", async () => {
    const chat = await newChat();
    const first = await ask(chat.id, "What is osmosis?", [SEED.documents.cellBiology]);
    const firstDone = first.at(-1);
    if (firstDone?.type !== "done") throw new Error("expected done");

    const second = await collect(
      await regenerateAnswer(chat.id, firstDone.data.message_id, options),
    );
    expect(second.at(-1)?.type).toBe("done");
    expect(text(second)).not.toBe(text(first));
    expect(citations(second)).toEqual(citations(first));

    const saved = await unwrap(api.GET("/chats/{chat_id}/messages", chatPath(chat.id)));
    expect(saved.items.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(saved.items[1]?.id).not.toBe(firstDone.data.message_id);
    expect(saved.items[1]?.content).toBe(text(second));
  });

  it("only regenerates the last answer", async () => {
    const chat = await newChat();
    const first = await ask(chat.id, "What is osmosis?", [SEED.documents.cellBiology]);
    await ask(chat.id, "And diffusion?", [SEED.documents.cellBiology]);
    const firstDone = first.at(-1);
    if (firstDone?.type !== "done") throw new Error("expected done");
    const error = await failure(regenerateAnswer(chat.id, firstDone.data.message_id, options));
    expect(error).toMatchObject({ status: 409, code: "message_not_regenerable" });
  });
});

describe("data export", () => {
  it("includes the chats and messages", async () => {
    const data = await unwrap(api.GET("/me/export"));
    expect(data.chats).toHaveLength(2);
    expect(data.chats[0]?.messages.length).toBeGreaterThan(0);
    expect(data.documents).toHaveLength(7);
  });
});

describe("follow-up questions", () => {
  it("uses the earlier question of the same conversation", async () => {
    const chat = await newChat();
    await ask(chat.id, "What is osmosis?", [SEED.documents.cellBiology]);
    const follow = await ask(chat.id, "Tell me more about it", [SEED.documents.cellBiology]);
    expect(citations(follow)[0]).toMatchObject({ page: 2 });
  });

  it("does not borrow from another conversation", async () => {
    const first = await newChat();
    await ask(first.id, "What is osmosis?", [SEED.documents.cellBiology]);
    const other = await newChat();
    const events = await ask(other.id, "What about zebras?", [SEED.documents.cellBiology]);
    expect(citations(events)).toEqual([]);
  });
});
