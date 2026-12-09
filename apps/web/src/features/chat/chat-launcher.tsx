"use client";

import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useChatUi } from "./chat-store";

/** The button at the bottom right that opens the assistant. Hidden while the panel is open. */
export function ChatLauncher() {
  const open = useChatUi((state) => state.open);
  const setOpen = useChatUi((state) => state.setOpen);
  if (open) return null;
  return (
    <Button
      size="lg"
      className="fixed right-4 bottom-4 z-30 shadow-lg"
      onClick={() => setOpen(true)}
    >
      <MessageCircle aria-hidden="true" /> Ask your books
    </Button>
  );
}
