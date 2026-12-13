"use client";

import { Check, MessageCircle, X } from "lucide-react";
import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useChats, useChatUi } from "@/features/chat";
import { useShelves } from "@/features/shelves";
import { useSession } from "@/lib/auth/session-store";
import { cn } from "@/lib/utils";
import { useGuide } from "./guide-store";

interface Step {
  title: string;
  description: string;
  done: boolean;
  action?: ReactNode;
}

/**
 * The first steps, for someone new: a shelf, a book, a question. Each ticks itself off from what the
 * library holds. It goes away for good once all three are done, or when it is hidden.
 */
export function GettingStarted() {
  const userId = useSession((state) => state.session?.userId);
  const hidden = useGuide((state) => userId !== undefined && state.hiddenFor.includes(userId));
  const hide = useGuide((state) => state.hide);
  const shelves = useShelves().data;
  const chats = useChats().data;
  const openAssistant = useChatUi((state) => state.setOpen);

  const known = shelves !== undefined && chats !== undefined;
  const hasShelf = known && shelves.length > 0;
  const hasBook = known && shelves.some((shelf) => shelf.document_count > 0);
  const hasQuestion = known && chats.pages.some((page) => page.items.length > 0);
  const finished = hasShelf && hasBook && hasQuestion;

  // Finished once is finished: deleting every conversation later must not bring the guide back.
  useEffect(() => {
    if (finished && userId) hide(userId);
  }, [finished, userId, hide]);

  if (!known || !userId || hidden || finished) return null;

  const first = shelves[0];
  const steps: Step[] = [
    {
      title: "Make a shelf",
      description: "A shelf holds books on one subject. Choose “New shelf” to make one.",
      done: hasShelf,
    },
    {
      title: "Add a book",
      description: "Open a shelf and choose “Add books”. PDF, Word, slides and text all work.",
      done: hasBook,
      action: first ? (
        <Button asChild>
          <Link href={`/shelves/${first.id}`}>
            <span className="max-w-48 truncate">Open {first.name}</span>
          </Link>
        </Button>
      ) : null,
    },
    {
      title: "Ask a question",
      description: "The answer comes from your books and shows the pages it used.",
      done: hasQuestion,
      action: (
        <Button onClick={() => openAssistant(true)}>
          <MessageCircle aria-hidden="true" /> Ask a question
        </Button>
      ),
    },
  ];
  const next = steps.findIndex((step) => !step.done);

  return (
    <section
      aria-labelledby="getting-started"
      className="flex flex-col gap-4 rounded-lg border-2 border-border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="getting-started" className="font-heading text-xl font-semibold">
          Getting started
        </h2>
        <Button
          variant="outline"
          onClick={() => {
            hide(userId);
            // The button goes with the guide, so the keyboard is given somewhere to be.
            document.getElementById("main")?.focus();
          }}
        >
          <X aria-hidden="true" /> Hide this guide
        </Button>
      </div>
      <ol className="flex flex-col gap-4">
        {steps.map((step, index) => (
          <li key={step.title} className="flex gap-3">
            <span
              aria-hidden="true"
              className={cn(
                "flex size-9 shrink-0 items-center justify-center rounded-full border-2 font-semibold",
                step.done
                  ? "border-primary bg-primary text-primary-foreground"
                  : index === next
                    ? "border-primary text-primary"
                    : "border-border text-muted-foreground",
              )}
            >
              {step.done ? <Check className="size-5" /> : index + 1}
            </span>
            <div className="flex min-w-0 flex-col items-start gap-1">
              <h3 className="font-heading text-lg font-semibold">
                {step.title}
                {step.done ? <span className="text-primary"> (done)</span> : null}
              </h3>
              <p className="text-muted-foreground">{step.description}</p>
              {index === next && step.action ? <div className="mt-1">{step.action}</div> : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
