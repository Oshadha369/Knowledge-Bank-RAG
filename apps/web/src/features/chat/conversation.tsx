"use client";

import { MessageCircle, RotateCcw, TriangleAlert } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { Button } from "@/components/ui/button";
import type { Citation, Message } from "@/lib/api/types";
import type { LiveAnswer } from "./answer-store";
import { AnswerBlock, QuestionBubble } from "./chat-message";

const CUT_SHORT = "This answer was cut short before it was finished.";
/** How close to the end still counts as reading the end. */
const NEAR_END = 48;

function Problem({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-lg border-2 border-destructive bg-destructive/5 p-4"
    >
      <p className="flex gap-2">
        <TriangleAlert className="size-6 shrink-0 text-destructive" aria-hidden="true" />
        <span>{children}</span>
      </p>
      {action}
    </div>
  );
}

export function Conversation({
  messages,
  live,
  problem,
  loading,
  error,
  onRetryLoad,
  onRewrite,
  onOpenSource,
}: {
  messages: Message[];
  live: LiveAnswer | null;
  /** Why the last question could not be asked. */
  problem: string | null;
  loading: boolean;
  error: unknown;
  onRetryLoad: () => void;
  onRewrite: (chatId: string, messageId: string) => void;
  onOpenSource: (citation: Citation) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const asked = live?.question ?? null;

  // The button that asked for a new answer goes away with the old one: the keyboard stays here.
  const replacing = live?.replacesId ?? null;
  useLayoutEffect(() => {
    if (replacing !== null) scroller.current?.focus();
  }, [replacing]);

  // A question just sent is followed, wherever the reader was.
  useLayoutEffect(() => {
    if (asked !== null) atEnd.current = true;
  }, [asked]);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [messages, live, problem]);

  // The live answer stands in for its saved copy, and for the one it replaces.
  const hidden = new Set(
    [live?.messageId, live?.replacesId, live?.question != null ? live.userMessageId : null].filter(
      Boolean,
    ),
  );
  const saved = messages.filter((message) => !hidden.has(message.id));
  const last = saved[saved.length - 1];
  const rewritable = !live && last?.role === "assistant" ? last : null;
  const writing = live?.status === "waiting" || live?.status === "streaming";
  const { chatId, messageId } = live ?? {};
  const rewriteLive = chatId && messageId ? () => onRewrite(chatId, messageId) : undefined;

  let empty: ReactNode = null;
  if (saved.length === 0 && !live) {
    if (error) empty = <ErrorState error={error} onRetry={onRetryLoad} />;
    else if (loading) empty = <ListSkeleton label="Loading your conversation" />;
    else {
      empty = (
        <EmptyState
          icon={MessageCircle}
          title="Ask a question"
          description="Answers come from your own books, with page numbers you can open. Choose a book to ask about that one only."
        />
      );
    }
  }

  return (
    <div
      ref={scroller}
      role="log"
      aria-label="Conversation"
      // Words are not read out one by one; the finished answer is announced separately.
      aria-live="off"
      tabIndex={0}
      className="min-h-0 flex-1 overflow-y-auto p-4 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-inset"
      onScroll={(event) => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
        atEnd.current = scrollHeight - scrollTop - clientHeight <= NEAR_END;
      }}
    >
      <div className="grid gap-5">
        {empty}
        {saved.map((message) =>
          message.role === "user" ? (
            <QuestionBubble
              key={message.id}
              text={message.content}
              mentionedIds={message.mentioned_document_ids}
            />
          ) : (
            <AnswerBlock
              key={message.id}
              text={message.content}
              citations={message.citations}
              note={message.incomplete ? CUT_SHORT : null}
              finished
              onOpenSource={onOpenSource}
              onRewrite={
                message === rewritable ? () => onRewrite(message.chat_id, message.id) : undefined
              }
            />
          ),
        )}
        {asked !== null && live ? (
          <QuestionBubble text={asked} mentionedIds={live.mentionedIds} />
        ) : null}
        {live && live.status === "waiting" ? (
          <p className="text-muted-foreground motion-safe:animate-pulse">Reading your books…</p>
        ) : null}
        {live && live.status !== "waiting" ? (
          <AnswerBlock
            text={live.text}
            citations={live.citations}
            note={live.status === "stopped" ? CUT_SHORT : null}
            finished={!writing}
            onOpenSource={onOpenSource}
            onRewrite={live.status === "failed" ? undefined : rewriteLive}
          />
        ) : null}
        {live?.status === "failed" ? (
          <Problem
            action={
              rewriteLive ? (
                <Button variant="outline" onClick={rewriteLive}>
                  <RotateCcw aria-hidden="true" /> Try again
                </Button>
              ) : null
            }
          >
            {live.problem}
          </Problem>
        ) : null}
        {problem ? <Problem>{problem}</Problem> : null}
      </div>
    </div>
  );
}
