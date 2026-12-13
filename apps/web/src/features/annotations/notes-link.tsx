"use client";

import { StickyNote } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** "Your notes" in the sidebar. */
export function NotesLink({ onNavigate }: { onNavigate?: () => void }) {
  const current = usePathname() === "/notes";
  return (
    <Link
      href="/notes"
      onClick={onNavigate}
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex min-h-11 shrink-0 items-center gap-3 rounded-md px-3 py-2 text-base outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring",
        current && "bg-secondary font-semibold text-secondary-foreground",
      )}
    >
      <StickyNote className="size-5" aria-hidden="true" />
      Your notes
    </Link>
  );
}
