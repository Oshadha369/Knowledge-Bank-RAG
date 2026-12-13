"use client";

import { keepPreviousData, useQuery, type QueryClient } from "@tanstack/react-query";
import { apiClient, unwrap } from "@/lib/api/client";
import { fetchAll } from "@/lib/api/fetch-all";
import type { Chat, Message } from "@/lib/api/types";

export const chatKeys = {
  all: ["chats"] as const,
  latest: () => [...chatKeys.all, "latest"] as const,
  messages: (chatId: string) => [...chatKeys.all, "messages", chatId] as const,
};

/** The conversation in use: the most recent one, or none before the first question. */
export function useLatestChat() {
  return useQuery({
    queryKey: chatKeys.latest(),
    queryFn: async () => {
      const page = await unwrap(apiClient.GET("/chats", { params: { query: { limit: 1 } } }));
      return page.items[0] ?? null;
    },
  });
}

export function useMessages(chatId: string | null) {
  return useQuery({
    queryKey: chatKeys.messages(chatId ?? ""),
    enabled: chatId !== null,
    queryFn: () =>
      fetchAll((cursor) =>
        unwrap(
          apiClient.GET("/chats/{chat_id}/messages", {
            params: { path: { chat_id: chatId ?? "" }, query: { limit: 100, cursor } },
          }),
        ),
      ),
  });
}

/** Books that can be asked about, filtered by name: the choices for "@". */
export function useMentionChoices(q: string, enabled: boolean) {
  return useQuery({
    // Under "documents", so anything that changes a book refreshes it.
    queryKey: ["documents", "mention", q] as const,
    enabled,
    staleTime: 0,
    queryFn: async () => {
      const page = await unwrap(
        apiClient.GET("/search", {
          params: { query: { limit: 8, status: "ready", ...(q ? { q } : {}) } },
        }),
      );
      return page.items;
    },
    placeholderData: keepPreviousData,
  });
}

export async function createChat(client: QueryClient, signal: AbortSignal): Promise<Chat> {
  const chat = await unwrap(apiClient.POST("/chats", { body: {}, signal }));
  // Given up on meanwhile, perhaps by signing out: the cache may now be someone else's.
  signal.throwIfAborted();
  client.setQueryData<Message[]>(chatKeys.messages(chat.id), []);
  client.setQueryData(chatKeys.latest(), chat);
  return chat;
}

/** Reads the messages again. Says whether the saved list now holds `messageId`. */
export async function refreshMessages(
  client: QueryClient,
  chatId: string,
  messageId: string | null,
): Promise<boolean> {
  // "all": the panel may be closed, and its list still has to be brought up to date.
  await client.invalidateQueries({ queryKey: chatKeys.all, refetchType: "all" });
  const messages = client.getQueryData<Message[]>(chatKeys.messages(chatId));
  return messages?.some((message) => message.id === messageId) ?? false;
}
