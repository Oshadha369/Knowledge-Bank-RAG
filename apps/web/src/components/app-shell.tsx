"use client";

import { Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  ChatLauncher,
  ChatPanel,
  CHAT_MAX_PERCENT,
  CHAT_MIN_PERCENT,
  useChatUi,
} from "@/features/chat";
import { AccountLinks } from "@/features/account";
import { NotesLink } from "@/features/annotations";
import { BookSearchForm } from "@/features/documents";
import { ShelfNav } from "@/features/shelves";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { RouteTracker } from "@/lib/in-app-history";
import { useMediaQuery } from "@/lib/use-media-query";
import { cn } from "@/lib/utils";

const BRAND = "flex min-h-11 items-center gap-2 font-heading text-xl font-bold text-foreground";

/**
 * The assistant beside the page. It reads the remembered width once, when it opens. Feeding the width
 * back into the panel while it is dragged would fight the drag.
 */
function AssistantSplit() {
  const [initialPercent] = useState(() => useChatUi.getState().splitPercent);
  const setSplitPercent = useChatUi((state) => state.setSplitPercent);
  return (
    <>
      <ResizableHandle
        withHandle
        aria-label="Resize the assistant. Use the left and right arrow keys."
      />
      <ResizablePanel
        id="assistant"
        defaultSize={`${initialPercent}%`}
        minSize={`${CHAT_MIN_PERCENT}%`}
        maxSize={`${CHAT_MAX_PERCENT}%`}
        onResize={(size) => setSplitPercent(size.asPercentage)}
      >
        <ChatPanel />
      </ResizablePanel>
    </>
  );
}

/**
 * The signed-in frame: shelf sidebar, page, and the assistant beside the page (large screens) or over it
 * (small screens). The page stays mounted when the assistant opens, so nothing on it is lost.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const wide = useMediaQuery("(min-width: 1024px)");
  const [menuOpen, setMenuOpen] = useState(false);
  // A book fills the page: no padding, no width limit, and it scrolls by itself.
  const reading = usePathname().startsWith("/documents/");
  const chatOpen = useChatUi((state) => state.open);
  const setChatOpen = useChatUi((state) => state.setOpen);

  const page = (
    <main
      id="main"
      tabIndex={-1}
      className={
        reading
          ? "h-full overflow-hidden"
          : "h-full scroll-pb-24 overflow-y-auto p-4 pb-24 md:p-8 md:pb-24"
      }
    >
      {/* A container, so card grids follow the room beside the assistant, not the window. */}
      {reading ? children : <div className="@container mx-auto max-w-5xl">{children}</div>}
    </main>
  );

  return (
    <div className="flex h-dvh flex-col">
      <RouteTracker />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-md focus:bg-background focus:px-4 focus:py-3 focus:font-semibold focus:ring-[3px] focus:ring-ring"
      >
        Skip to main content
      </a>

      {/* With little height, a book needs the room more. Its Back button leads to the menu. */}
      <header
        className={cn(
          "flex items-center gap-3 border-b border-border p-2 lg:hidden",
          reading && "short:hidden",
        )}
      >
        <Button variant="outline" onClick={() => setMenuOpen(true)}>
          <Menu aria-hidden="true" /> Shelves
        </Button>
        <Link href="/library" className={cn(BRAND, "text-lg")}>
          <BrandMark className="size-8" />
          Knowledge Bank
        </Link>
      </header>
      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="left" className="w-80 max-w-[90vw] gap-4 overflow-y-auto p-4">
          <SheetTitle className={BRAND}>
            <BrandMark />
            Knowledge Bank
          </SheetTitle>
          <SheetDescription className="sr-only">Choose a shelf</SheetDescription>
          <BookSearchForm onDone={() => setMenuOpen(false)} />
          <ShelfNav onNavigate={() => setMenuOpen(false)} />
          <NotesLink onNavigate={() => setMenuOpen(false)} />
          <AccountLinks onNavigate={() => setMenuOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-72 shrink-0 flex-col gap-4 border-r border-border p-4 lg:flex lg:overflow-y-auto">
          <Link href="/library" className={BRAND}>
            <BrandMark />
            Knowledge Bank
          </Link>
          <BookSearchForm />
          <ShelfNav />
          <NotesLink />
          <AccountLinks />
        </aside>

        <div className="min-w-0 flex-1">
          {wide ? (
            <ResizablePanelGroup orientation="horizontal">
              <ResizablePanel id="page" minSize="30%">
                {page}
              </ResizablePanel>
              {chatOpen ? <AssistantSplit /> : null}
            </ResizablePanelGroup>
          ) : (
            page
          )}
        </div>
      </div>

      {!wide ? (
        <Sheet open={chatOpen} onOpenChange={setChatOpen}>
          <SheetContent
            side="right"
            className="w-full max-w-none gap-0 p-0 sm:max-w-none"
            // Escape closes the list of books first, then the assistant.
            onEscapeKeyDown={(event) => {
              const target = event.target as Element | null;
              if (target?.getAttribute("data-picker") === "open") event.preventDefault();
            }}
          >
            <SheetTitle className="sr-only">Ask your books</SheetTitle>
            <SheetDescription className="sr-only">Ask questions about your books</SheetDescription>
            <ChatPanel overPage />
          </SheetContent>
        </Sheet>
      ) : null}
      <ChatLauncher />
    </div>
  );
}
