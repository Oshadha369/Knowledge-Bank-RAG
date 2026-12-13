"use client";

import { MessageCircle } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { useChatUi } from "./chat-store";

/** The button at the bottom right that opens the assistant. Hidden while the panel is open. */
export function ChatLauncher() {
  const open = useChatUi((state) => state.open);
  const setOpen = useChatUi((state) => state.setOpen);
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);

  // Focus comes back here when the assistant closes, unless it has gone somewhere useful.
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) {
      button.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  if (open) return null;
  return (
    <Button
      ref={button}
      size="lg"
      className="fixed right-4 bottom-4 z-30 shadow-lg"
      onClick={() => setOpen(true)}
    >
      <MessageCircle aria-hidden="true" /> Ask your books
    </Button>
  );
}
