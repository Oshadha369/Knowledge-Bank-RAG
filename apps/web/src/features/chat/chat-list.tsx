"use client";

import { MessageCircle, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Chat } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { forgetChat, isAnswering, newChatKey, selectChat, useAnswer } from "./answer-store";
import { useChats, useDeleteChat } from "./chat-queries";
import { RenameChatDialog } from "./rename-chat-dialog";

const DATE = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

/** Every conversation, with a way to open, rename or delete each. */
export function ChatList({ onOpen }: { onOpen: () => void }) {
  const chats = useChats();
  const selected = useAnswer((state) => state.selected);
  const lives = useAnswer((state) => state.lives);
  const [renaming, setRenaming] = useState<Chat | null>(null);
  const [deleting, setDeleting] = useState<Chat | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // The Options button whose menu opened a dialog gets the keyboard back when the dialog closes.
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const opener = useRef("");
  const all = chats.data?.pages.flatMap((page) => page.items) ?? [];

  useEffect(() => heading.current?.focus(), []);

  const remove = useDeleteChat((id) => {
    forgetChat(id);
    // The dialog may still be closing: it must not hand the keyboard to the row being removed.
    opener.current = "";
    if (useAnswer.getState().selected === id) {
      selectChat(all.find((chat) => chat.id !== id)?.id ?? newChatKey());
    }
    heading.current?.focus();
  });

  const returnFocus = (event: Event) => {
    event.preventDefault();
    // After a deletion the button is gone, or about to be: the heading takes the keyboard.
    const button = buttons.current.get(opener.current);
    (button?.isConnected ? button : heading.current)?.focus();
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <div className="grid gap-3">
        <h3
          ref={heading}
          tabIndex={-1}
          className="rounded-sm font-heading text-lg font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          Your conversations
        </h3>
        {chats.isPending ? <ListSkeleton label="Loading your conversations" /> : null}
        {chats.isError && !chats.data ? (
          <ErrorState error={chats.error} onRetry={() => void chats.refetch()} />
        ) : null}
        {chats.data && all.length === 0 ? (
          <EmptyState
            icon={MessageCircle}
            title="No conversations yet"
            description="Ask a question and it is kept here."
          />
        ) : null}
        <ul className="grid gap-2">
          {all.map((chat) => (
            <li key={chat.id} className="flex items-stretch gap-2">
              <Button
                variant="outline"
                aria-current={chat.id === selected ? "true" : undefined}
                className={cn(
                  "grid h-auto min-w-0 flex-1 justify-start justify-items-start gap-1 py-2 text-left whitespace-normal",
                  chat.id === selected && "border-primary bg-secondary",
                )}
                onClick={() => {
                  selectChat(chat.id);
                  onOpen();
                }}
              >
                <span className="min-w-0 break-words">{chat.title}</span>
                <span className="text-sm font-normal text-muted-foreground">
                  {isAnswering(lives[chat.id])
                    ? "Answering…"
                    : DATE.format(new Date(chat.updated_at))}
                </span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    className="h-auto px-3"
                    aria-label={`Options for ${chat.title}`}
                    ref={(button) => {
                      if (button) buttons.current.set(chat.id, button);
                    }}
                  >
                    <MoreHorizontal aria-hidden="true" /> Options
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-48">
                  <DropdownMenuItem
                    onSelect={() => {
                      opener.current = chat.id;
                      setRenaming(chat);
                    }}
                  >
                    <Pencil aria-hidden="true" /> Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      opener.current = chat.id;
                      setDeleting(chat);
                    }}
                  >
                    <Trash2 aria-hidden="true" /> Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
        {chats.isFetchNextPageError ? (
          <p role="alert" className="font-semibold text-destructive">
            More conversations couldn&apos;t be loaded.
          </p>
        ) : null}
        {chats.hasNextPage ? (
          <Button
            variant="outline"
            disabled={chats.isFetchingNextPage}
            onClick={() => void chats.fetchNextPage()}
          >
            {chats.isFetchingNextPage
              ? "Loading…"
              : chats.isFetchNextPageError
                ? "Try again"
                : "Show more"}
          </Button>
        ) : null}
      </div>
      <RenameChatDialog
        chat={renaming}
        onClose={() => setRenaming(null)}
        onCloseAutoFocus={returnFocus}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        onCloseAutoFocus={returnFocus}
        title="Delete this conversation?"
        description={`"${deleting?.title ?? ""}" and everything asked and answered in it will be deleted. Your books are not affected.`}
        confirmLabel="Delete conversation"
        destructive
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id, { onError: notify.error });
        }}
      />
    </div>
  );
}
