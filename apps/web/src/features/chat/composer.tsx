"use client";

import { AtSign, BookOpen, Send, Square, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useDeletedBooks, useMentionChoices } from "./chat-queries";
import { EMPTY_DRAFT, MAX_MENTIONS, useComposer, type Mention } from "./composer-store";
import { findMention } from "./mention";

const MAX_QUESTION = 4000;

/** The shelf that is open, if one is. */
function useOpenShelf(): string | null {
  return /^\/shelves\/([^/]+)/.exec(usePathname())?.[1] ?? null;
}

export function Composer({
  chatKey,
  ready,
  answering,
  onSend,
  onStop,
}: {
  /** The conversation the question is for. */
  chatKey: string;
  /** False until the conversation has loaded. */
  ready: boolean;
  answering: boolean;
  onSend: (question: { content: string; mentions: Mention[]; shelfId: string | null }) => void;
  onStop: () => void;
}) {
  const { draft, mentions } = useComposer((state) => state.drafts[chatKey] ?? EMPTY_DRAFT);
  const { shelfOnly, setShelfOnly, addMention, removeMention } = useComposer();
  const saveDraft = useComposer((state) => state.setDraft);
  const setDraft = (text: string) => saveDraft(chatKey, text);
  const shelfId = useOpenShelf();
  const field = useRef<HTMLTextAreaElement>(null);
  const [cursor, setCursor] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const listId = useId();
  const fieldId = useId();

  // A caret position waiting for the text it belongs to. It is set as soon as that text is in the
  // box, before the next key can arrive: any later and it would move the caret under the typing.
  const pendingCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    field.current?.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  });

  // A book deleted since it was chosen cannot be asked about.
  const deleted = useDeletedBooks(mentions.map((mention) => mention.id));
  useEffect(() => {
    for (const id of deleted) removeMention(chatKey, id);
  }, [deleted, chatKey, removeMention]);

  // Opening the assistant puts the cursor where the question goes.
  useEffect(() => field.current?.focus(), []);

  const typing = findMention(draft, Math.min(cursor, draft.length));
  const picking = typing !== null && typing.start !== dismissedAt && mentions.length < MAX_MENTIONS;
  const found = useMentionChoices(picking ? typing.query.trim() : "", picking);
  const choices = picking
    ? (found.data ?? []).filter((book) => !mentions.some((mention) => mention.id === book.id))
    : [];
  const active = Math.min(highlighted, Math.max(0, choices.length - 1));
  const optionId = (index: number) => `${listId}-${index}`;
  // Books still being looked up, or a list left from an earlier search. Nothing is highlighted then,
  // and Enter neither chooses (it could be the wrong book) nor sends (about the whole library).
  const looking = picking && (found.isPending || found.isPlaceholderData);

  const moveCursor = (position: number) => {
    setCursor(position);
    pendingCaret.current = position;
  };

  const choose = (book: Mention) => {
    if (!typing) return;
    setDraft(draft.slice(0, typing.start) + draft.slice(cursor));
    addMention(chatKey, { id: book.id, name: book.name });
    moveCursor(typing.start);
    setHighlighted(0);
    field.current?.focus();
  };

  const startMention = () => {
    const before = draft && !/\s$/.test(draft) ? `${draft} ` : draft;
    setDraft(`${before}@`);
    setDismissedAt(null);
    setHighlighted(0);
    field.current?.focus();
    moveCursor(before.length + 1);
  };

  const send = () => {
    const content = draft.trim();
    if (!content || answering || !ready) return;
    setDismissedAt(null);
    onSend({
      content,
      mentions,
      shelfId: shelfOnly && mentions.length === 0 ? shelfId : null,
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (looking && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      return;
    }
    if (picking && choices.length > 0) {
      const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (step) {
        event.preventDefault();
        setHighlighted((active + step + choices.length) % choices.length);
        return;
      }
      const book = looking ? undefined : choices[active];
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && book) {
        event.preventDefault();
        choose(book);
        return;
      }
    }
    if (picking && event.key === "Escape") {
      event.preventDefault();
      setDismissedAt(typing.start);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  return (
    <form
      className="grid gap-2 border-t border-border p-3 short:gap-1 short:p-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {mentions.length > 0 ? (
        <ul aria-label="Books this question is about" className="flex flex-wrap gap-2">
          {mentions.map((mention) => (
            <li key={mention.id}>
              <Button
                type="button"
                variant="secondary"
                className="h-auto min-h-11 max-w-full text-left whitespace-normal"
                onClick={() => removeMention(chatKey, mention.id)}
              >
                <BookOpen aria-hidden="true" />
                <span className="min-w-0 break-words">{mention.name}</span>
                <X aria-hidden="true" />
                <span className="sr-only">: remove from this question</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : shelfId ? (
        <label className="flex min-h-11 items-center gap-3 font-semibold">
          <input
            type="checkbox"
            className="size-5 accent-primary"
            checked={shelfOnly}
            onChange={(event) => setShelfOnly(event.target.checked)}
          />
          Search this shelf only
        </label>
      ) : null}

      <Label htmlFor={fieldId} className="short:sr-only">
        Your question
      </Label>
      <div className="relative">
        {picking ? (
          <div className="absolute inset-x-0 bottom-full z-10 mb-1 max-h-60 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg">
            <ul id={listId} role="listbox" aria-label="Choose a book">
              {choices.map((book, index) => (
                <li
                  key={book.id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={!looking && index === active}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center gap-2 rounded-sm px-3 py-2",
                    !looking &&
                      index === active &&
                      "bg-accent font-semibold text-accent-foreground",
                  )}
                  // Keeps the cursor in the question.
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlighted(index)}
                  onClick={() => choose(book)}
                >
                  <BookOpen className="size-5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-words">{book.name}</span>
                </li>
              ))}
            </ul>
            {found.isError ? (
              <div className="grid justify-items-start gap-2 px-3 py-2">
                <p>Your books couldn&apos;t be looked up.</p>
                <Button
                  type="button"
                  variant="outline"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void found.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : choices.length === 0 ? (
              <p className="px-3 py-2 text-muted-foreground">
                {found.isPending ? "Looking…" : "No finished book by that name."}
              </p>
            ) : null}
          </div>
        ) : null}
        <Textarea
          id={fieldId}
          ref={field}
          value={draft}
          rows={2}
          maxLength={MAX_QUESTION}
          className="max-h-40 short:max-h-20 short:min-h-12"
          placeholder="Ask about your books. Type @ to choose one."
          aria-autocomplete="list"
          aria-controls={picking ? listId : undefined}
          aria-activedescendant={!looking && choices.length > 0 ? optionId(active) : undefined}
          // Tells the sheet around the assistant that Escape closes this list first.
          data-picker={picking ? "open" : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            setCursor(event.target.selectionStart);
            setHighlighted(0);
            if (!findMention(event.target.value, event.target.selectionStart)) setDismissedAt(null);
          }}
          onSelect={(event) => setCursor(event.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
        />
      </div>
      <p className="sr-only" role="status">
        {picking && choices.length > 0
          ? `${choices.length} ${choices.length === 1 ? "book" : "books"} to choose from. Use the arrow keys, then Enter.`
          : ""}
      </p>

      <div className="flex flex-wrap justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={mentions.length >= MAX_MENTIONS}
          onClick={startMention}
        >
          <AtSign aria-hidden="true" /> Choose a book
        </Button>
        {answering ? (
          <Button
            key="stop"
            type="button"
            variant="outline"
            onClick={() => {
              onStop();
              // This button is about to be replaced.
              field.current?.focus();
            }}
          >
            <Square aria-hidden="true" /> Stop
          </Button>
        ) : (
          <Button key="send" type="submit" disabled={!ready || !draft.trim()}>
            <Send aria-hidden="true" /> Send
          </Button>
        )}
      </div>
    </form>
  );
}
