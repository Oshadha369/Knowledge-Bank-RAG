"use client";

import type { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { askQuestion, regenerateAnswer, type ChatStreamEvent } from "@/lib/api/chat-stream";
import { apiClient, ApiError, unwrap } from "@/lib/api/client";
import { friendlyMessage } from "@/lib/api/error-messages";
import type { Citation } from "@/lib/api/types";
import { useSession } from "@/lib/auth/session-store";
import { chatKeys, createChat, refreshMessages } from "./chat-queries";
import { EMPTY_DRAFT, useComposer, type Mention } from "./composer-store";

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
  /** The conversation on screen: its id, or a stand-in until it is made. Null before the list is read. */
  selected: string | null;
  /** Goes up when another conversation is opened, but not when a new one merely gets its id. */
  opened: number;
  /** The answer in progress in each conversation, so they never mix and switching loses none. */
  lives: Record<string, LiveAnswer>;
  /** Why a conversation's last question could not be asked at all. */
  problems: Record<string, string>;
  /** Read out by screen readers: the finished answer, not every word. */
  announcement: string;
}

const initialState: AnswerState = {
  selected: null,
  opened: 0,
  lives: {},
  problems: {},
  announcement: "",
};

export const useAnswer = create<AnswerState>()(() => initialState);

export const isAnswering = (live: LiveAnswer | null | undefined): boolean =>
  live?.status === "waiting" || live?.status === "streaming";

const NEW = "new:";
export const newChatKey = (): string => NEW + crypto.randomUUID();
/** A conversation that the server does not know about yet. */
export const isNewChat = (key: string): boolean => key.startsWith(NEW);

/** One request for an answer. Only the newest one of a conversation may change what is shown there. */
interface Run {
  /** The conversation it belongs to. Changes once, when a new conversation gets its id. */
  key: string;
  controller: AbortController;
  client: QueryClient;
  /** Puts things back if the request is stopped or refused before the answer starts. */
  undo: (() => void) | null;
  /** Stop was pressed before the server had named the answer: it is stopped as soon as it has. */
  stopRequested: boolean;
  /** The conversation was made for this request. */
  created: boolean;
}

const runs = new Map<string, Run>();
const isCurrent = (run: Run): boolean => runs.get(run.key) === run;

function setLive(key: string, live: LiveAnswer | null): void {
  useAnswer.setState((state) => {
    const lives = { ...state.lives };
    if (live) lives[key] = live;
    else delete lives[key];
    return { lives };
  });
}

function setProblem(key: string, problem: string | null): void {
  useAnswer.setState((state) => {
    const problems = { ...state.problems };
    if (problem) problems[key] = problem;
    else delete problems[key];
    return { problems };
  });
}

const liveOf = (key: string): LiveAnswer | undefined => useAnswer.getState().lives[key];

function patch(key: string, changes: Partial<LiveAnswer>): void {
  const live = liveOf(key);
  if (live) setLive(key, { ...live, ...changes });
}

/** Moves everything held for one conversation to another key. */
function rekey(run: Run, to: string): void {
  const from = run.key;
  const live = liveOf(from);
  runs.delete(from);
  run.key = to;
  runs.set(to, run);
  setLive(from, null);
  if (live) setLive(to, live);
  setProblem(from, null);
  useComposer.getState().move(from, to);
  useAnswer.setState((state) => (state.selected === from ? { selected: to } : state));
}

const READY_ELSEWHERE = "An answer is ready in another conversation.";
const STOPPED_ELSEWHERE = "An answer in another conversation was stopped.";
const UNFINISHED_ELSEWHERE = "An answer in another conversation didn't finish.";

/** What a screen reader hears: `here` if that conversation is on screen, `elsewhere` if not. */
function announce(key: string, here: string, elsewhere: string): void {
  const onScreen = useAnswer.getState().selected === key;
  useAnswer.setState({ announcement: onScreen ? here : elsewhere });
}

export function selectChat(key: string): void {
  useAnswer.setState((state) => ({ selected: key, opened: state.opened + 1, announcement: "" }));
}

/**
 * The conversation the panel starts with, once it is known which that is. Nothing was open before, so
 * what has been typed meanwhile belongs to it, and the box is left as it is: rebuilding it would lose
 * the cursor's place.
 */
export function openFirstChat(key: string): void {
  useComposer.getState().move("", key);
  useAnswer.setState({ selected: key });
}

/** A new conversation that was left with something typed, asked or gone wrong in it. */
function unfinishedNewChat(): string | null {
  const { lives, problems } = useAnswer.getState();
  const { drafts } = useComposer.getState();
  const typed = Object.keys(drafts).filter(
    (key) => drafts[key]?.draft.trim() || drafts[key]?.mentions.length,
  );
  return (
    [...Object.keys(problems), ...typed].find(
      (key) => isNewChat(key) && !isAnswering(lives[key]),
    ) ?? null
  );
}

export function startNewChat(): void {
  const { selected, lives } = useAnswer.getState();
  // Already on an untouched new conversation: nothing to make.
  if (selected && isNewChat(selected) && !lives[selected]) return;
  // Coming back to "New chat" brings back what was left there.
  selectChat(unfinishedNewChat() ?? newChatKey());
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
  run: Run,
  chatId: string,
  events: AsyncGenerator<ChatStreamEvent>,
): Promise<void> {
  const { client } = run;
  let waiting = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!waiting || !isCurrent(run)) return;
    const live = liveOf(run.key);
    if (live) setLive(run.key, { ...live, status: "streaming", text: live.text + waiting });
    waiting = "";
  };

  try {
    for await (const event of events) {
      if (!isCurrent(run)) return;
      switch (event.type) {
        case "start":
          run.undo = null;
          patch(run.key, {
            messageId: event.data.message_id,
            userMessageId: event.data.user_message_id,
          });
          // The server now has the question, and with it a new conversation has its name.
          void client.invalidateQueries({ queryKey: chatKeys.list() });
          if (run.stopRequested) {
            run.stopRequested = false;
            void stop(run.key);
          }
          break;
        case "token":
          waiting += event.data.text;
          timer ??= setTimeout(flush, FLUSH_MS);
          break;
        case "citation":
          flush();
          patch(run.key, { citations: [...(liveOf(run.key)?.citations ?? []), event.data] });
          break;
        case "done": {
          flush();
          const { incomplete, message_id } = event.data;
          patch(run.key, { status: incomplete ? "stopped" : "done" });
          const saved = await refreshMessages(client, chatId, message_id);
          if (!isCurrent(run)) return;
          if (incomplete) announce(run.key, "Answer stopped.", STOPPED_ELSEWHERE);
          else announce(run.key, liveOf(run.key)?.text ?? "", READY_ELSEWHERE);
          if (saved) setLive(run.key, null);
          break;
        }
        case "error":
          flush();
          // On screen the failure is an alert, which is read out by itself.
          announce(run.key, "", UNFINISHED_ELSEWHERE);
          patch(run.key, {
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

async function start(
  client: QueryClient,
  key: string,
  request: (run: Run) => Promise<{ chatId: string; events: AsyncGenerator<ChatStreamEvent> }>,
  putBack: (key: string) => void,
): Promise<void> {
  const run: Run = {
    key,
    controller: new AbortController(),
    client,
    undo: null,
    stopRequested: false,
    created: false,
  };
  run.undo = () => putBack(run.key);
  runs.set(key, run);
  let chatId: string | null = null;
  try {
    const answer = await request(run);
    chatId = answer.chatId;
    if (!isCurrent(run)) return;
    patch(run.key, { chatId });
    await follow(run, chatId, answer.events);
  } catch (error) {
    if (!isCurrent(run)) return;
    if (liveOf(run.key)?.messageId && chatId) {
      // The answer had started, so it is on the server: keep what arrived and offer another try.
      patch(run.key, { status: "failed", problem: INTERRUPTED_MESSAGE });
      announce(run.key, "", UNFINISHED_ELSEWHERE);
      void refreshMessages(client, chatId, null);
      return;
    }
    const gone = error instanceof ApiError && error.code === "chat_not_found";
    if (gone) {
      // Deleted elsewhere: carry the question over to a new conversation.
      rekey(run, newChatKey());
    } else if (run.created) {
      // Made for a question that was then refused: take it away again, so none is left empty.
      try {
        await unwrap(
          apiClient.DELETE("/chats/{chat_id}", { params: { path: { chat_id: run.key } } }),
        );
        if (!isCurrent(run)) return;
        rekey(run, newChatKey());
      } catch {
        if (!isCurrent(run)) return;
      }
    }
    void client.invalidateQueries({ queryKey: chatKeys.list() });
    putBack(run.key);
    // Nothing of the deleted conversation belongs in the new one.
    if (gone) setLive(run.key, null);
    setProblem(run.key, friendlyMessage(error));
    announce(run.key, "", "A question in another conversation couldn't be asked.");
  }
}

export interface Question {
  /** The conversation on screen; a new one is made on the server with its first question. */
  key: string;
  content: string;
  mentions: Mention[];
  shelfId: string | null;
}

export function ask(client: QueryClient, question: Question): Promise<void> {
  const { key } = question;
  const content = question.content.trim();
  const previous = liveOf(key) ?? null;
  if (!content || isAnswering(previous)) return Promise.resolve();
  const chatId = isNewChat(key) ? null : key;
  useComposer.getState().setQuestion(key, EMPTY_DRAFT);
  setProblem(key, null);
  setLive(
    key,
    blankAnswer({
      chatId,
      question: content,
      mentionedIds: question.mentions.map((mention) => mention.id),
    }),
  );
  announce(key, "Reading your books…", "");
  return start(
    client,
    key,
    async (run) => {
      const { signal } = run.controller;
      let id = chatId;
      if (!id) {
        id = (await createChat(client, signal)).id;
        rekey(run, id);
        run.created = true;
        patch(run.key, { chatId: id });
      }
      signal.throwIfAborted();
      const events = await askQuestion(
        id,
        {
          content,
          mentioned_document_ids: question.mentions.map((mention) => mention.id),
          ...(question.shelfId ? { shelf_id: question.shelfId } : {}),
        },
        { signal },
      );
      return { chatId: id, events };
    },
    (at) => {
      // Nothing was asked: give the question back, unless another is already being typed.
      if (!useComposer.getState().drafts[at]?.draft) {
        useComposer
          .getState()
          .setQuestion(at, { draft: question.content, mentions: question.mentions });
      }
      setLive(at, previous);
      useAnswer.setState({ announcement: "" });
    },
  );
}

export function regenerate(client: QueryClient, chatId: string, messageId: string): Promise<void> {
  const previous = liveOf(chatId) ?? null;
  if (isAnswering(previous)) return Promise.resolve();
  setProblem(chatId, null);
  setLive(chatId, blankAnswer({ chatId, replacesId: messageId }));
  announce(chatId, "Writing a new answer…", "");
  return start(
    client,
    chatId,
    async (run) => ({
      chatId,
      events: await regenerateAnswer(chatId, messageId, { signal: run.controller.signal }),
    }),
    (at) => {
      setLive(at, previous);
      useAnswer.setState({ announcement: "" });
    },
  );
}

/** Lets the saved copy of an abandoned answer take over, once the server has written it. */
function settle(run: Run, chatId: string, messageId: string | null): void {
  setTimeout(() => {
    void refreshMessages(run.client, chatId, messageId).then((saved) => {
      if (saved && liveOf(run.key)?.messageId === messageId) setLive(run.key, null);
    });
  }, SETTLE_MS);
}

/** Ends the request here. Closing the connection makes the server stop too. */
function abandon(run: Run): void {
  run.controller.abort();
  runs.delete(run.key);
  const live = liveOf(run.key);
  if (!live) return;
  if (live.messageId) patch(run.key, { status: "stopped" });
  else run.undo?.();
  announce(run.key, "Answer stopped.", STOPPED_ELSEWHERE);
  if (live.chatId) settle(run, live.chatId, live.messageId);
}

/** Stops the answer being written and keeps the words that arrived. */
export async function stop(key: string): Promise<void> {
  const live = liveOf(key);
  const run = runs.get(key);
  if (!live || !run || !isAnswering(live)) return;
  if (!live.chatId || !live.messageId) {
    // The question may already be saved, so wait to be told what to stop. Pressed again: give up.
    if (run.stopRequested) abandon(run);
    else run.stopRequested = true;
    return;
  }
  try {
    await unwrap(
      apiClient.POST("/chats/{chat_id}/messages/{message_id}/stop", {
        params: { path: { chat_id: live.chatId, message_id: live.messageId } },
      }),
    );
    // The stream now ends by itself, with `done`.
  } catch {
    // By now this may be a failure about an answer that is gone: leave a newer one alone.
    if (isCurrent(run)) abandon(run);
  }
}

/** Drops everything held for a conversation that has been deleted. */
export function forgetChat(key: string): void {
  runs.get(key)?.controller.abort();
  runs.delete(key);
  setLive(key, null);
  setProblem(key, null);
  useComposer.getState().forget(key);
}

/** Forgets the conversation on screen, the answers in progress and anything typed. */
export function resetChat(): void {
  for (const run of runs.values()) run.controller.abort();
  runs.clear();
  useAnswer.setState(initialState);
  useComposer.setState({ drafts: {}, shelfOnly: false });
}

// A conversation belongs to one person: it goes when that person's session does.
useSession.subscribe((state, before) => {
  if (before.session && state.session?.userId !== before.session.userId) resetChat();
});
