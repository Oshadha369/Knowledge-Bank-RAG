"use client";

import { MessageCircle, X } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { useChatUi } from "./chat-store";

/** The assistant panel. Questions and answers arrive in a later step; for now it shows the empty view. */
export function ChatPanel({ showClose = true }: { showClose?: boolean }) {
  const setOpen = useChatUi((state) => state.setOpen);
  return (
    <section aria-label="Assistant" className="flex h-full flex-col bg-background">
      <header className="flex items-center justify-between gap-2 border-b border-border p-3">
        <h2 className="font-heading text-xl font-semibold">Ask your books</h2>
        {showClose ? (
          <Button variant="outline" onClick={() => setOpen(false)}>
            <X aria-hidden="true" /> Close
          </Button>
        ) : null}
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        <EmptyState
          icon={MessageCircle}
          title="Ask a question"
          description="Soon you will be able to ask questions here and get answers from your own books, with page numbers you can open."
        />
      </div>
    </section>
  );
}
