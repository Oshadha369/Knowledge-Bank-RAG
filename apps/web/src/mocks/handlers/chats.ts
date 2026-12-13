import { HttpResponse } from "msw";
import { planAnswer, SCENARIO_MARKER, withContext, type ScopedDoc } from "../answers";
import {
  DAILY_QUESTION_LIMIT,
  findChat,
  findDocument,
  findShelf,
  now,
  questionsToday,
  settleDocuments,
} from "../db/helpers";
import { commit, getDb } from "../db/store";
import type { MockDb } from "../db/types";
import { noContent, paginate, param, readBody, route, text, uuid, uuidList } from "../http";
import { ApiProblem, problems } from "../http-problem";
import { activeStreams, estimateTokens, startAnswerStream } from "../stream";

const DEFAULT_TITLE = "New chat";
const TITLE_LENGTH = 48;

function markers(content: string): Set<string> {
  return new Set(
    [...content.matchAll(SCENARIO_MARKER)].map((match) => (match[1] ?? "").toLowerCase()),
  );
}

function scopeOf(
  db: MockDb,
  mentioned: string[],
  shelfId: string | undefined,
): { docs: ScopedDoc[]; explicit: boolean } {
  const rows =
    mentioned.length > 0
      ? mentioned.map((id) => findDocument(db, id))
      : db.documents.filter((row) => !shelfId || row.shelf_id === shelfId);
  return {
    docs: rows.map((row) => ({
      id: row.id,
      name: row.name,
      sample: row.sample,
      status: row.status,
    })),
    explicit: mentioned.length > 0,
  };
}

/** Checks the limits and records that a question was asked. */
function countQuestion(db: MockDb, scenarios: ReadonlySet<string>): void {
  if (scenarios.has("ratelimit")) {
    throw new ApiProblem(
      429,
      "rate_limited",
      "You're asking too fast. Please wait a moment.",
      undefined,
      {
        "Retry-After": "30",
      },
    );
  }
  if (scenarios.has("quota") || questionsToday(db) >= DAILY_QUESTION_LIMIT) {
    throw problems.quota("You've reached today's question limit. It resets tomorrow.");
  }
  db.questionTimes.push(now());
}

function titleFrom(content: string): string {
  const clean = content.replace(SCENARIO_MARKER, "").replace(/\s+/g, " ").trim() || DEFAULT_TITLE;
  return clean.length > TITLE_LENGTH ? `${clean.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : clean;
}

export const chatHandlers = [
  route.get("/chats", async ({ request }) => {
    const db = await getDb();
    const rows = [...db.chats].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return HttpResponse.json(paginate(rows, new URL(request.url)));
  }),

  route.post("/chats", async ({ request }) => {
    const body = await readBody(request).catch(() => ({}));
    const db = await getDb();
    const timestamp = now();
    const chat = {
      id: crypto.randomUUID(),
      title: text(body, "title", { max: 120, required: false }) ?? DEFAULT_TITLE,
      created_at: timestamp,
      updated_at: timestamp,
    };
    db.chats.push(chat);
    await commit();
    return HttpResponse.json(chat, { status: 201 });
  }),

  route.patch("/chats/:chat_id", async (info) => {
    const body = await readBody(info.request);
    const db = await getDb();
    const chat = findChat(db, param(info, "chat_id"));
    chat.title = text(body, "title", { max: 120 });
    await commit();
    return HttpResponse.json(chat);
  }),

  route.delete("/chats/:chat_id", async (info) => {
    const db = await getDb();
    const chat = findChat(db, param(info, "chat_id"));
    db.chats = db.chats.filter((candidate) => candidate.id !== chat.id);
    db.messages = db.messages.filter((message) => message.chat_id !== chat.id);
    await commit();
    return noContent();
  }),

  route.get("/chats/:chat_id/messages", async (info) => {
    const db = await getDb();
    const chat = findChat(db, param(info, "chat_id"));
    const rows = db.messages.filter((message) => message.chat_id === chat.id);
    return HttpResponse.json(paginate(rows, new URL(info.request.url)));
  }),

  route.post("/chats/:chat_id/messages", async (info) => {
    const body = await readBody(info.request);
    const db = await getDb();
    const chat = findChat(db, param(info, "chat_id"));
    const content = text(body, "content", { max: 4000 });
    const mentioned = [...new Set(uuidList(body, "mentioned_document_ids", 20))];
    const shelfId = uuid(body, "shelf_id", false);
    if (shelfId) findShelf(db, shelfId);

    const scenarios = markers(content);
    if (settleDocuments(db)) await commit();
    const scope = scopeOf(db, mentioned, shelfId);
    countQuestion(db, scenarios);
    const previous = db.messages
      .filter((message) => message.chat_id === chat.id && message.role === "user")
      .at(-1)?.content;

    const timestamp = now();
    const userMessageId = crypto.randomUUID();
    db.messages.push({
      id: userMessageId,
      chat_id: chat.id,
      role: "user",
      content,
      citations: [],
      mentioned_document_ids: mentioned,
      incomplete: false,
      created_at: timestamp,
    });
    const isFirstQuestion =
      db.messages.filter((m) => m.chat_id === chat.id && m.role === "user").length === 1;
    if (isFirstQuestion && chat.title === DEFAULT_TITLE) chat.title = titleFrom(content);
    chat.updated_at = timestamp;
    await commit();

    return startAnswerStream({
      chatId: chat.id,
      messageId: crypto.randomUUID(),
      userMessageId,
      plan: planAnswer({
        question: withContext(content, previous),
        ...scope,
        variant: 0,
        forceNotFound: scenarios.has("notfound"),
      }),
      scenarios,
      tokensIn: estimateTokens(content) + 400,
    });
  }),

  route.post("/chats/:chat_id/messages/:message_id/stop", async (info) => {
    const db = await getDb();
    findChat(db, param(info, "chat_id"));
    const state = activeStreams.get(param(info, "message_id"));
    if (state) state.stopped = true;
    return noContent();
  }),

  route.post("/chats/:chat_id/messages/:message_id/regenerate", async (info) => {
    const db = await getDb();
    const chat = findChat(db, param(info, "chat_id"));
    const messages = db.messages.filter((message) => message.chat_id === chat.id);
    const last = messages[messages.length - 1];
    const asked = messages[messages.length - 2];
    if (
      !last ||
      last.id !== param(info, "message_id") ||
      last.role !== "assistant" ||
      asked?.role !== "user"
    ) {
      throw problems.conflict(
        "message_not_regenerable",
        "Only the last answer in a chat can be written again.",
      );
    }
    const scenarios = markers(asked.content);
    scenarios.delete("quota");
    scenarios.delete("ratelimit");
    countQuestion(db, scenarios);
    if (settleDocuments(db)) await commit();
    const mentioned = asked.mentioned_document_ids.filter((id) =>
      db.documents.some((row) => row.id === id),
    );
    const scope = scopeOf(db, mentioned, undefined);
    db.messages = db.messages.filter((message) => message.id !== last.id);
    await commit();

    return startAnswerStream({
      chatId: chat.id,
      messageId: crypto.randomUUID(),
      userMessageId: asked.id,
      plan: planAnswer({
        question: withContext(
          asked.content,
          messages
            .slice(0, -2)
            .filter((message) => message.role === "user")
            .at(-1)?.content,
        ),
        ...scope,
        variant: 1 + (last.content.length % 2),
        forceNotFound: scenarios.has("notfound"),
      }),
      scenarios,
      tokensIn: estimateTokens(asked.content) + 400,
    });
  }),
];
