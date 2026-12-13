"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, MessagesSquare, SquarePen, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Citation } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { usePageRequests } from "@/lib/page-requests";
import {
  ask,
  isAnswering,
  isNewChat,
  newChatKey,
  regenerate,
  openFirstChat,
  startNewChat,
  stop,
  useAnswer,
} from "./answer-store";
import { ChatList } from "./chat-list";
import { useChats, useMessages } from "./chat-queries";
import { useChatUi } from "./chat-store";
import { Composer } from "./composer";
import { Conversation } from "./conversation";

/** The assistant: the conversations, the one that is open, and the box the next question is typed in. */
export function ChatPanel({
  overPage = false,
}: {
  /** True when the panel covers the page (small screens) rather than sitting beside it. */
  overPage?: boolean;
}) {
  const setOpen = useChatUi((state) => state.setOpen);
  const router = useRouter();
  const client = useQueryClient();
  const chats = useChats();
  const selected = useAnswer((state) => state.selected);
  const opened = useAnswer((state) => state.opened);
  const live = useAnswer((state) => (selected ? (state.lives[selected] ?? null) : null));
  const problem = useAnswer((state) => (selected ? (state.problems[selected] ?? null) : null));
  const announcement = useAnswer((state) => state.announcement);
  const chatId = selected && !isNewChat(selected) ? selected : null;
  const messages = useMessages(chatId);
  const [listing, setListing] = useState(false);
  const all = chats.data?.pages.flatMap((page) => page.items);
  const mostRecent = all?.[0]?.id;

  // The most recent conversation opens first. Once chosen it stays, however the order then changes.
  useEffect(() => {
    if (selected === null && chats.data) openFirstChat(mostRecent ?? newChatKey());
  }, [selected, chats.data, mostRecent]);

  // A conversation past the first page still needs its name: read on until it is found.
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = chats;
  const unnamed = chatId !== null && all !== undefined && !all.some((chat) => chat.id === chatId);
  useEffect(() => {
    if (unnamed && hasNextPage && !isFetchingNextPage && !isFetchNextPageError) {
      void fetchNextPage();
    }
  }, [unnamed, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  const title =
    all?.find((chat) => chat.id === selected)?.title ??
    (selected && isNewChat(selected) ? "New conversation" : "");

  const openSource = (citation: Citation) => {
    const address = `/documents/${citation.document_id}?page=${citation.page}`;
    const here = `${window.location.pathname}${window.location.search}`;
    if (here === address) usePageRequests.getState().request(citation.document_id);
    else router.push(address);
    if (overPage) setOpen(false);
  };

  return (
    <section aria-label="Assistant" className="flex h-full flex-col bg-background">
      <header
        className={cn(
          "grid gap-2 border-b border-border p-3 short:flex short:flex-wrap short:items-center short:p-2",
          overPage && "short:pr-14",
        )}
      >
        {/* The sheet on small screens has its own close button in this corner. */}
        <div className="flex min-h-11 items-center justify-between gap-2 short:flex-1">
          <div className={cn("min-w-0", overPage && "pr-12 short:pr-0")}>
            <h2 className="font-heading text-xl font-semibold">Ask your books</h2>
            {listing ? null : (
              <p className="truncate text-sm text-muted-foreground" title={title}>
                {title}
              </p>
            )}
          </div>
          {overPage ? null : (
            <Button variant="outline" onClick={() => setOpen(false)}>
              <X aria-hidden="true" /> Close
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-2 short:flex-nowrap">
          {listing ? (
            <Button variant="outline" className="flex-1" onClick={() => setListing(false)}>
              <ArrowLeft aria-hidden="true" /> Back
            </Button>
          ) : (
            <Button variant="outline" className="flex-1" onClick={() => setListing(true)}>
              <MessagesSquare aria-hidden="true" /> All chats
            </Button>
          )}
          <Button
            variant="outline"
            className="flex-1"
            onClick={() => {
              startNewChat();
              setListing(false);
            }}
          >
            <SquarePen aria-hidden="true" /> New chat
          </Button>
        </div>
      </header>
      {listing ? (
        <ChatList onOpen={() => setListing(false)} />
      ) : (
        <>
          <Conversation
            key={opened}
            messages={messages.data ?? []}
            live={live}
            problem={problem}
            loading={selected === null || (chatId !== null && messages.isPending)}
            error={selected === null ? chats.error : messages.data ? null : messages.error}
            onRetryLoad={() => void (selected === null ? chats.refetch() : messages.refetch())}
            onRewrite={(id, messageId) => void regenerate(client, id, messageId)}
            onOpenSource={openSource}
          />
          <Composer
            key={`ask-${opened}`}
            chatKey={selected ?? ""}
            // Without knowing which conversation is open, the question could land in the wrong one.
            ready={selected !== null}
            answering={isAnswering(live)}
            onSend={(question) => {
              if (selected) void ask(client, { key: selected, ...question });
            }}
            onStop={() => {
              if (selected) void stop(selected);
            }}
          />
        </>
      )}
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </section>
  );
}
