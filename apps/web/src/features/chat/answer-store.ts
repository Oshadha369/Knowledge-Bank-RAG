"use client";

import type { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { askQuestion, regenerateAnswer, type ChatStreamEvent } from "@/lib/api/chat-stream";
import { apiClient, ApiError, unwrap } from "@/lib/api/client";
import { friendlyMessage } from "@/lib/api/error-messages";
import type { Citation } from "@/lib/api/types";
import { useSession } from "@/lib/auth/session-store";
import { createChat, refreshMessages } from "./chat-queries";
import { useComposer, type Mention } from "./composer-store";

/** Words arrive faster than they are worth drawing: they are added to the screen this often. */
const FLUSH_MS = 50;
/** How long the server gets to save an answer after the connection is closed on it. */
const SETTLE_MS = 1000;
export const INTERRUPTED_MESSAGE =
  "The connection dropped before the answer was finished. Please try again.";

/**
 * The answer on screen that the message list cannot show yet. `done` and `stopped` stay only until
 * the saved copy can be read.
 */
export interface LiveAnswer {
  chatId: string | null;
  /** Null when an old answer is being written again. */
  question: string | null;
  mentionedIds: string[];
  userMessageId: string | null;
  messageId: string | null;
  /** The saved answer this one takes the place of. */
  replacesId: string | null;
  text: string;
  citations: Citation[];
  status: "waiting" | "streaming" | "done" | "stopped" | "failed";
  problem: string | null;
}

interface AnswerState {
  live: LiveAnswer | null;
  /** Why the last question could not be asked at all. */
  problem: string | null;
  /** Read out by screen readers: the finished answer, not every word. */
  announcement: string;
}

const initialState: AnswerState = { live: null, problem: null, announcement: "" };

export const useAnswer = create<AnswerState>()(() => initialState);

export const isAnswering = (live: LiveAnswer | null): boolean =>
  live?.status === "waiting" || live?.status === "streaming";

/** Only the newest request may change the screen; stopping or signing out makes the others stale. */
let current: AbortController | null = null;
/** Puts things back if the request in progress is stopped before the answer starts. */
let undo: (() => void) | null = null;
/** Stop was pressed before the server had named the answer: it is stopped as soon as it has. */
let stopRequested = false;
let cache: QueryClient | null = null;

function patch(changes: Partial<LiveAnswer>): void {
  useAnswer.setState((state) => (state.live ? { live: { ...state.live, ...changes } } : state));
}

function blankAnswer(changes: Partial<LiveAnswer>): LiveAnswer {
  return {
    chatId: null,
    question: null,
    mentionedIds: [],
    userMessageId: null,
    messageId: null,
    replacesId: null,
    text: "",
    citations: [],
    status: "waiting",
    problem: null,
    ...changes,
  };
}

async function follow(
  client: QueryClient,
  chatId: string,
  events: AsyncGenerator<ChatStreamEvent>,
  controller: AbortController,
): Promise<void> {
  let waiting = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!waiting || current !== controller) return;
    const text = waiting;
    waiting = "";
    useAnswer.setState((state) =>
      state.live
        ? { live: { ...state.live, status: "streaming", text: state.live.text + text } }
        : state,
    );
  };

  try {
    for await (const event of events) {
      if (current !== controller) return;
      switch (event.type) {
        case "start":
          undo = null;
          patch({ messageId: event.data.message_id, userMessageId: event.data.user_message_id });
          if (stopRequested) {
            stopRequested = false;
            void stop();
          }
          break;
        case "token":
          waiting += event.data.text;
          timer ??= setTimeout(flush, FLUSH_MS);
          break;
        case "citation":
          flush();
          useAnswer.setState((state) =>
            state.live
              ? { live: { ...state.live, citations: [...state.live.citations, event.data] } }
              : state,
          );
          break;
        case "done": {
          flush();
          const { incomplete, message_id } = event.data;
          patch({ status: incomplete ? "stopped" : "done" });
          const saved = await refreshMessages(client, chatId, message_id);
          if (current !== controller) return;
          const text = useAnswer.getState().live?.text ?? "";
          useAnswer.setState((state) => ({
            announcement: incomplete ? "Answer stopped." : text,
            live: saved ? null : state.live,
          }));
          break;
        }
        case "error":
          flush();
          patch({
            status: "failed",
            problem: friendlyMessage(new ApiError(0, event.data.code, event.data.message)),
          });
          // The server keeps what it wrote; reading it now lets it stay after the next question.
          void refreshMessages(client, chatId, null);
          break;
      }
    }
  } finally {
    flush();
  }
}

async function run(
  client: QueryClient,
  start: (
    signal: AbortSignal,
  ) => Promise<{ chatId: string; events: AsyncGenerator<ChatStreamEvent> }>,
  putBack: () => void,
): Promise<void> {
  const controller = new AbortController();
  current = controller;
  undo = putBack;
  stopRequested = false;
  cache = client;
  let chatId: string | null = null;
  try {
    const request = await start(controller.signal);
    chatId = request.chatId;
    if (current !== controller) return;
    patch({ chatId });
    await follow(client, chatId, request.events, controller);
  } catch (error) {
    if (current !== controller) return;
    const live = useAnswer.getState().live;
    if (live?.messageId && chatId) {
      // The answer had started, so it is on the server: keep what arrived and offer another try.
      patch({ status: "failed", problem: INTERRUPTED_MESSAGE });
      void refreshMessages(client, chatId, null);
      return;
    }
    putBack();
    useAnswer.setState({ problem: friendlyMessage(error) });
    if (error instanceof ApiError && error.status === 404) {
      void client.invalidateQueries({ queryKey: ["chats"] });
    }
  }
}

export interface Question {
  /** Null before the first question of all: a conversation is made then. */
  chatId: string | null;
  content: string;
  mentions: Mention[];
  shelfId: string | null;
}

export function ask(client: QueryClient, question: Question): Promise<void> {
  const content = question.content.trim();
  if (!content || isAnswering(useAnswer.getState().live)) return Promise.resolve();
  const previous = useAnswer.getState().live;
  useComposer.setState({ draft: "", mentions: [] });
  useAnswer.setState({
    live: blankAnswer({
      chatId: question.chatId,
      question: content,
      mentionedIds: question.mentions.map((mention) => mention.id),
    }),
    problem: null,
    announcement: "Reading your books…",
  });
  return run(
    client,
    async (signal) => {
      const chatId = question.chatId ?? (await createChat(client, signal)).id;
      signal.throwIfAborted();
      const events = await askQuestion(
        chatId,
        {
          content,
          mentioned_document_ids: question.mentions.map((mention) => mention.id),
          ...(question.shelfId ? { shelf_id: question.shelfId } : {}),
        },
        { signal },
      );
      return { chatId, events };
    },
    () => {
      // Nothing was asked: give the question back, unless another is already being typed.
      useComposer.setState((state) =>
        state.draft ? state : { draft: question.content, mentions: question.mentions },
      );
      useAnswer.setState({ live: previous, announcement: "" });
    },
  );
}

export function regenerate(client: QueryClient, chatId: string, messageId: string): Promise<void> {
  if (isAnswering(useAnswer.getState().live)) return Promise.resolve();
  const previous = useAnswer.getState().live;
  useAnswer.setState({
    live: blankAnswer({ chatId, replacesId: messageId }),
    problem: null,
    announcement: "Writing a new answer…",
  });
  return run(
    client,
    async (signal) => ({ chatId, events: await regenerateAnswer(chatId, messageId, { signal }) }),
    () => useAnswer.setState({ live: previous, announcement: "" }),
  );
}

/** Lets the saved copy of an abandoned answer take over, once the server has written it. */
function settle(client: QueryClient, chatId: string, messageId: string | null): void {
  setTimeout(() => {
    void refreshMessages(client, chatId, messageId).then((saved) => {
      if (saved && useAnswer.getState().live?.messageId === messageId) {
        useAnswer.setState({ live: null });
      }
    });
  }, SETTLE_MS);
}

/** Ends the request here. Closing the connection makes the server stop too. */
function abandon(): void {
  current?.abort();
  current = null;
  const live = useAnswer.getState().live;
  if (!live) return;
  if (live.messageId) patch({ status: "stopped" });
  else undo?.();
  useAnswer.setState({ announcement: "Answer stopped." });
  if (cache && live.chatId) settle(cache, live.chatId, live.messageId);
}

/** Stops the answer being written and keeps the words that arrived. */
export async function stop(): Promise<void> {
  const live = useAnswer.getState().live;
  if (!live || !isAnswering(live)) return;
  if (!live.chatId || !live.messageId) {
    // The question may already be saved, so wait to be told what to stop. Pressed again: give up.
    if (stopRequested) abandon();
    else stopRequested = true;
    return;
  }
  const request = current;
  try {
    await unwrap(
      apiClient.POST("/chats/{chat_id}/messages/{message_id}/stop", {
        params: { path: { chat_id: live.chatId, message_id: live.messageId } },
      }),
    );
    // The stream now ends by itself, with `done`.
  } catch {
    // By now this may be a failure about an answer that is gone: leave a newer one alone.
    if (current === request) abandon();
  }
}

/** Forgets the answer in progress and anything typed. */
export function resetChat(): void {
  current?.abort();
  current = null;
  undo = null;
  stopRequested = false;
  useAnswer.setState(initialState);
  useComposer.setState({ draft: "", mentions: [], shelfOnly: false });
}

// A conversation belongs to one person: it goes when that person's session does.
useSession.subscribe((state, before) => {
  if (before.session && state.session?.userId !== before.session.userId) resetChat();
});
