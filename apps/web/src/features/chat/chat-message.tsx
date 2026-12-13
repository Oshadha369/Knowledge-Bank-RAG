"use client";

import { BookOpen, Copy, RotateCcw } from "lucide-react";
import { memo } from "react";
import Markdown, { type Components } from "react-markdown";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import { useDocument } from "@/features/documents";
import type { Citation } from "@/lib/api/types";
import { plainText } from "./plain-text";

// The answer quotes people's documents, so nothing in it may load or link to anything.
const BLOCKED = ["a", "img"];

const heading: Components["h1"] = ({ children }) => (
  <h3 className="font-heading text-lg font-semibold">{children}</h3>
);
const COMPONENTS: Components = {
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
  ul: ({ children }) => <ul className="list-disc pl-6">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="list-decimal pl-6">
      {children}
    </ol>
  ),
  pre: ({ children }) => (
    <pre
      tabIndex={0}
      className="overflow-x-auto rounded-md bg-muted p-3 text-sm focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      {children}
    </pre>
  ),
};

// Kept from being read again while another answer streams, which matters in a long conversation.
const AnswerText = memo(function AnswerText({ text }: { text: string }) {
  return (
    <Markdown components={COMPONENTS} disallowedElements={BLOCKED} unwrapDisallowed skipHtml>
      {text}
    </Markdown>
  );
});

/** The names of the books a question was about. */
function MentionedBook({ id }: { id: string }) {
  const book = useDocument(id);
  return (
    <li className="flex items-center gap-1">
      <BookOpen className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{book.data?.name ?? "A book"}</span>
    </li>
  );
}

export function QuestionBubble({ text, mentionedIds }: { text: string; mentionedIds: string[] }) {
  return (
    <div className="ml-8 grid gap-1 justify-self-end rounded-lg bg-secondary p-3 text-secondary-foreground">
      <span className="sr-only">You asked:</span>
      <p className="break-words whitespace-pre-wrap">{text}</p>
      {mentionedIds.length > 0 ? (
        <ul aria-label="Asked about" className="grid gap-1 text-sm">
          {mentionedIds.map((id) => (
            <MentionedBook key={id} id={id} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Sources({
  citations,
  onOpen,
}: {
  citations: Citation[];
  onOpen: (citation: Citation) => void;
}) {
  if (citations.length === 0) return null;
  return (
    <div className="grid gap-2">
      <h3 className="text-sm font-semibold text-muted-foreground">Where this comes from</h3>
      <ul aria-label="Sources" className="grid gap-2">
        {citations.map((citation) => {
          const label = `[${citation.index}] ${citation.document_name}, page ${citation.page}`;
          return (
            <li key={citation.index}>
              {citation.document_available ? (
                <Button
                  variant="outline"
                  className="grid h-auto w-full justify-start justify-items-start gap-1 py-2 text-left whitespace-normal"
                  onClick={() => onOpen(citation)}
                >
                  <span className="break-words">{label}</span>
                  {citation.quote ? (
                    <span className="line-clamp-2 text-sm font-normal text-muted-foreground">
                      “{citation.quote}”
                    </span>
                  ) : null}
                </Button>
              ) : (
                <p className="rounded-md border border-dashed border-border p-3 text-muted-foreground">
                  [{citation.index}] {citation.document_name}: book deleted
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(plainText(text));
    notify.success("Answer copied");
  } catch (error) {
    notify.error(error);
  }
}

export function AnswerBlock({
  text,
  citations,
  note,
  finished,
  onOpenSource,
  onRewrite,
}: {
  text: string;
  citations: Citation[];
  /** Says that the answer is not whole. */
  note?: string | null;
  finished: boolean;
  onOpenSource: (citation: Citation) => void;
  /** Present on the one answer that can be written again. */
  onRewrite?: (() => void) | undefined;
}) {
  return (
    <article aria-label="Answer" className="grid gap-3">
      <div className="grid gap-3 break-words">
        <AnswerText text={text} />
      </div>
      {note ? <p className="text-sm font-semibold text-muted-foreground">{note}</p> : null}
      <Sources citations={citations} onOpen={onOpenSource} />
      {finished ? (
        <div className="flex flex-wrap gap-2">
          {text ? (
            <Button variant="outline" onClick={() => void copy(text)}>
              <Copy aria-hidden="true" /> Copy
            </Button>
          ) : null}
          {onRewrite ? (
            <Button variant="outline" onClick={onRewrite}>
              <RotateCcw aria-hidden="true" /> Write again
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
