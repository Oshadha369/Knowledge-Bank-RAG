"use client";

import { BookOpen, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useShelves } from "@/features/shelves";
import { BookCollection, LayoutToggle } from "./book-collection";
import { useShelfDocuments } from "./document-queries";
import { AddBooksButton } from "./upload/upload-dialog";

function useDebounced(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** The books on one shelf, with a name filter and a choice of cards or rows. */
export function ShelfBooks({ shelfId }: { shelfId: string }) {
  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 300);
  const query = useShelfDocuments(shelfId, q);
  const shelfName = useShelves().data?.find((shelf) => shelf.id === shelfId)?.name ?? "this shelf";

  return (
    <section aria-label="Books on this shelf" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex max-w-md min-w-60 flex-1 items-end gap-2">
          <div className="flex-1">
            <FormField id="shelf-filter" label="Find a book on this shelf">
              {(control) => (
                <Input
                  {...control}
                  type="search"
                  autoComplete="off"
                  placeholder="Type part of a name"
                  value={text}
                  maxLength={200}
                  onChange={(event) => setText(event.target.value)}
                />
              )}
            </FormField>
          </div>
          {text ? (
            <Button variant="outline" onClick={() => setText("")}>
              <X aria-hidden="true" /> Clear
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AddBooksButton shelfId={shelfId} shelfName={shelfName} />
          <LayoutToggle />
        </div>
      </div>

      <BookCollection
        query={query}
        loadingLabel="Loading your books"
        empty={
          q ? (
            <EmptyState
              icon={Search}
              title="No books match"
              description={`Nothing on this shelf has "${q}" in its name.`}
              action={<Button onClick={() => setText("")}>Show all books</Button>}
            />
          ) : (
            <EmptyState
              icon={BookOpen}
              title="No books on this shelf yet"
              description="Add a PDF, Word, Excel, PowerPoint, text or Markdown file and it will appear here."
              action={<AddBooksButton shelfId={shelfId} shelfName={shelfName} />}
            />
          )
        }
      />
    </section>
  );
}
