"use client";

import { Library } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { PageHeader } from "@/components/page-header";
import { SHELF_COLOR_CLASSES } from "@/lib/palette";
import { SHELF_ICONS } from "@/lib/shelf-icons";
import { cn } from "@/lib/utils";
import { NewShelfButton } from "./new-shelf-button";
import { ShelfActions } from "./shelf-actions";
import { booksLabel } from "./shelf-list";
import { useShelves } from "./shelf-queries";

/** Home: every shelf as a card. */
export function LibraryView({ guide }: { guide?: ReactNode }) {
  const shelves = useShelves();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Your library"
        description="Pick a shelf to see its books."
        actions={<NewShelfButton />}
      />

      {shelves.isPending ? <ListSkeleton rows={3} label="Loading your shelves" /> : null}
      {shelves.isError ? (
        <ErrorState
          title="Couldn't load your library"
          error={shelves.error}
          onRetry={() => void shelves.refetch()}
        />
      ) : null}
      {shelves.data && shelves.data.length === 0 ? (
        <EmptyState
          icon={Library}
          title="Your library is empty"
          description="Start with a shelf for one subject, like Biology or Taxes. Then add your books to it."
          action={<NewShelfButton />}
        />
      ) : null}
      {guide}
      {shelves.data && shelves.data.length > 0 ? (
        <ul className="grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-3">
          {shelves.data.map((shelf) => {
            const Icon = SHELF_ICONS[shelf.icon];
            const color = SHELF_COLOR_CLASSES[shelf.color];
            return (
              <li
                key={shelf.id}
                className={cn(
                  "flex flex-col gap-3 rounded-lg border-2 border-border p-4",
                  color.tint,
                )}
              >
                <Link
                  href={`/shelves/${shelf.id}`}
                  className="flex min-h-11 items-center gap-3 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
                >
                  <Icon className={cn("size-8 shrink-0", color.text)} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block truncate font-heading text-xl font-semibold text-foreground">
                      {shelf.name}
                    </span>
                    <span className="block text-foreground">
                      {booksLabel(shelf.document_count)}
                    </span>
                  </span>
                </Link>
                <div>
                  <ShelfActions shelf={shelf} />
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
