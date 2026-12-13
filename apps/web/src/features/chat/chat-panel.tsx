"use client";

import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { Citation } from "@/lib/api/types";
import { usePageRequests } from "@/lib/page-requests";
import { ask, isAnswering, regenerate, stop, useAnswer } from "./answer-store";
import { useLatestChat, useMessages } from "./chat-queries";
import { useChatUi } from "./chat-store";
import { Composer } from "./composer";
import { Conversation } from "./conversation";

/** The assistant: the conversation, and the box the next question is typed in. */
export function ChatPanel({
  overPage = false,
}: {
  /** True when the panel covers the page (small screens) rather than sitting beside it. */
  overPage?: boolean;
}) {
  const setOpen = useChatUi((state) => state.setOpen);
  const router = useRouter();
  const client = useQueryClient();
  const chat = useLatestChat();
  const chatId = chat.data?.id ?? null;
  const messages = useMessages(chatId);
  const live = useAnswer((state) => state.live);
  const problem = useAnswer((state) => state.problem);
  const announcement = useAnswer((state) => state.announcement);
  const answering = isAnswering(live);

  const openSource = (citation: Citation) => {
    const address = `/documents/${citation.document_id}?page=${citation.page}`;
    const here = `${window.location.pathname}${window.location.search}`;
    if (here === address) usePageRequests.getState().request(citation.document_id);
    else router.push(address);
    if (overPage) setOpen(false);
  };

  return (
    <section aria-label="Assistant" className="flex h-full flex-col bg-background">
      <header className="flex min-h-[4.25rem] items-center justify-between gap-2 border-b border-border p-3">
        <h2 className="font-heading text-xl font-semibold">Ask your books</h2>
        {overPage ? null : (
          <Button variant="outline" onClick={() => setOpen(false)}>
            <X aria-hidden="true" /> Close
          </Button>
        )}
      </header>
      <Conversation
        messages={messages.data ?? []}
        live={live}
        problem={problem}
        loading={chat.isPending || (chatId !== null && messages.isPending)}
        error={chat.data === undefined ? chat.error : messages.data ? null : messages.error}
        onRetryLoad={() => void (chat.data === undefined ? chat.refetch() : messages.refetch())}
        onRewrite={(id, messageId) => void regenerate(client, id, messageId)}
        onOpenSource={openSource}
      />
      <p className="sr-only" role="status">
        {announcement}
      </p>
      <Composer
        // Without knowing whether there is a conversation, sending could start a second one.
        ready={chat.data !== undefined}
        answering={answering}
        onSend={(question) => void ask(client, { chatId, ...question })}
        onStop={() => void stop()}
      />
    </section>
  );
}
