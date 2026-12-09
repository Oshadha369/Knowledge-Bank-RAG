"use client";

import { BookOpen } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { ApiError } from "@/lib/api/client";
import { SHELF_ICONS } from "@/lib/shelf-icons";
import { ShelfActions } from "./shelf-actions";
import { booksLabel } from "./shelf-list";
import { useShelves } from "./shelf-queries";

const NOT_FOUND = new ApiError(404, "shelf_not_found", "Shelf not found");

/** One shelf: its name, look and actions. The book list itself arrives with document management. */
export function ShelfView({ shelfId }: { shelfId: string }) {
  const router = useRouter();
  const shelves = useShelves();
  const shelf = shelves.data?.find((candidate) => candidate.id === shelfId);

  if (shelves.isPending) return <ListSkeleton rows={2} label="Loading this shelf" />;
  if (shelves.isError) {
    return (
      <ErrorState
        title="Couldn't load this shelf"
        error={shelves.error}
        onRetry={() => void shelves.refetch()}
      />
    );
  }
  if (!shelf) {
    return (
      <div className="flex flex-col gap-4">
        <ErrorState title="Shelf not found" error={NOT_FOUND} />
        <div>
          <Link href="/library" className={buttonVariants({ variant: "outline" })}>
            Back to your library
          </Link>
        </div>
      </div>
    );
  }

  const Icon = SHELF_ICONS[shelf.icon];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={shelf.name}
        description={booksLabel(shelf.document_count)}
        actions={<ShelfActions shelf={shelf} onDeleted={() => router.push("/library")} />}
      />
      <EmptyState
        icon={shelf.document_count === 0 ? BookOpen : Icon}
        title={
          shelf.document_count === 0
            ? "No books on this shelf yet"
            : `${booksLabel(shelf.document_count)} on this shelf`
        }
        description={
          shelf.document_count === 0
            ? "Books you add to this shelf will appear here."
            : "The list of books on this shelf is coming next."
        }
      />
    </div>
  );
}
