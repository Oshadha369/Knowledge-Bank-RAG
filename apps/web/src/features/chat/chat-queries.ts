"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { apiClient, ApiError, unwrap } from "@/lib/api/client";
import { fetchAll } from "@/lib/api/fetch-all";
import type { Chat, Message } from "@/lib/api/types";

const CHATS_PAGE = 30;

export const chatKeys = {
  all: ["chats"] as const,
  list: () => [...chatKeys.all, "list"] as const,
  messages: (chatId: string) => [...chatKeys.all, "messages", chatId] as const,
};

/** The conversations, most recently used first. */
export function useChats() {
  return useInfiniteQuery({
    queryKey: chatKeys.list(),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        apiClient.GET("/chats", { params: { query: { limit: CHATS_PAGE, cursor: pageParam } } }),
      ),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
}

/** Every message of one conversation. `chatId` is null while the conversation is not yet made. */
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

export function useRenameChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      unwrap(
        apiClient.PATCH("/chats/{chat_id}", {
          params: { path: { chat_id: id } },
          body: { title },
        }),
      ),
    // Also after a failure: the conversation may have been deleted somewhere else.
    onSettled: () => client.invalidateQueries({ queryKey: chatKeys.list() }),
  });
}

/** `onDeleted` runs once the server has agreed, before the list is read again. */
export function useDeleteChat(onDeleted: (id: string) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      try {
        await unwrap(apiClient.DELETE("/chats/{chat_id}", { params: { path: { chat_id: id } } }));
      } catch (error) {
        // Already deleted somewhere else: that is what was asked for.
        if (!(error instanceof ApiError && error.code === "chat_not_found")) throw error;
      }
    },
    onSuccess: async (_nothing, id) => {
      onDeleted(id);
      client.removeQueries({ queryKey: chatKeys.messages(id) });
    },
    onSettled: () => client.invalidateQueries({ queryKey: chatKeys.list() }),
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

/**
 * Which of the chosen books have since been deleted. Asked under "documents", so any change to the
 * books, wherever it is made, asks again.
 */
export function useDeletedBooks(ids: readonly string[]): string[] {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: ["documents", "chosen", id] as const,
      staleTime: 0,
      retry: false,
      queryFn: async () => {
        try {
          await unwrap(apiClient.GET("/documents/{id}", { params: { path: { id } } }));
          return false;
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) return true;
          throw error;
        }
      },
    })),
    combine: (results) => ids.filter((_, index) => results[index]?.data === true),
  });
}

export async function createChat(client: QueryClient, signal: AbortSignal): Promise<Chat> {
  const chat = await unwrap(apiClient.POST("/chats", { body: {}, signal }));
  // Given up on meanwhile, perhaps by signing out: the cache may now be someone else's.
  signal.throwIfAborted();
  client.setQueryData<Message[]>(chatKeys.messages(chat.id), []);
  return chat;
}

/** Reads the conversation again. Says whether the saved messages now hold `messageId`. */
export async function refreshMessages(
  client: QueryClient,
  chatId: string,
  messageId: string | null,
): Promise<boolean> {
  // "all": the conversation may not be on screen, and still has to be brought up to date.
  await Promise.all(
    [chatKeys.list(), chatKeys.messages(chatId)].map((queryKey) =>
      client.invalidateQueries({ queryKey, refetchType: "all" }),
    ),
  );
  const messages = client.getQueryData<Message[]>(chatKeys.messages(chatId));
  return messages?.some((message) => message.id === messageId) ?? false;
}
