"use client";

import type { UseInfiniteQueryResult, InfiniteData } from "@tanstack/react-query";
import { LayoutGrid, List } from "lucide-react";
import type { ReactNode } from "react";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { Button } from "@/components/ui/button";
import { useShelves } from "@/features/shelves";
import type { Document } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { BookItem } from "./book-item";
import { useBookView, type BookLayout } from "./book-view-store";

export function LayoutToggle() {
  const layout = useBookView((state) => state.layout);
  const setLayout = useBookView((state) => state.setLayout);
  const options: { value: BookLayout; label: string; icon: typeof List }[] = [
    { value: "grid", label: "Cards", icon: LayoutGrid },
    { value: "list", label: "List", icon: List },
  ];
  return (
    <div role="group" aria-label="How to show your books" className="flex gap-2">
      {options.map(({ value, label, icon: Icon }) => (
        <Button
          key={value}
          variant={layout === value ? "secondary" : "outline"}
          aria-pressed={layout === value}
          onClick={() => setLayout(value)}
        >
          <Icon aria-hidden="true" /> {label}
        </Button>
      ))}
    </div>
  );
}

type Query = UseInfiniteQueryResult<
  InfiniteData<{ items: Document[]; next_cursor: string | null }>
>;

/** Loading, error, empty and list states for any list of books, with "Show more" for long lists. */
export function BookCollection({
  query,
  empty,
  loadingLabel,
  showShelf = false,
}: {
  query: Query;
  empty: ReactNode;
  loadingLabel: string;
  showShelf?: boolean;
}) {
  const layout = useBookView((state) => state.layout);
  const shelves = useShelves().data;

  if (query.isPending) return <ListSkeleton rows={3} label={loadingLabel} />;
  if (query.isError) {
    return (
      <ErrorState
        title="Couldn't load your books"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const documents = query.data.pages.flatMap((page) => page.items);
  if (documents.length === 0) return empty;

  return (
    <div className="flex flex-col gap-4">
      <h2 className="sr-only">Books</h2>
      <ul
        className={cn(
          "gap-4",
          layout === "grid" ? "grid @lg:grid-cols-2 @3xl:grid-cols-3" : "flex flex-col",
        )}
      >
        {documents.map((document) => (
          <BookItem
            key={document.id}
            document={document}
            layout={layout}
            shelf={
              showShelf
                ? (() => {
                    const found = shelves?.find((shelf) => shelf.id === document.shelf_id);
                    return found ? { id: found.id, name: found.name } : undefined;
                  })()
                : undefined
            }
          />
        ))}
      </ul>
      {query.hasNextPage ? (
        <div>
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? "Loading…" : "Show more books"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
