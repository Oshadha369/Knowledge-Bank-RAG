"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { BookCollection, LayoutToggle } from "./book-collection";
import { useSearchDocuments } from "./document-queries";

/** Books from every shelf whose name matches the words in the address. */
export function SearchResults() {
  const q = (useSearchParams().get("q") ?? "").trim();
  const query = useSearchDocuments(q);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Search results"
        description={
          q ? `Books with "${q}" in the name` : "Type part of a book's name in the search box."
        }
        actions={<LayoutToggle />}
      />
      {q ? (
        <BookCollection
          query={query}
          showShelf
          loadingLabel="Searching your books"
          empty={
            <EmptyState
              icon={Search}
              title="No books match"
              description={`None of your books has "${q}" in its name. Check the spelling, or try fewer letters.`}
              action={
                <Link href="/library" className={buttonVariants()}>
                  Back to your library
                </Link>
              }
            />
          }
        />
      ) : null}
    </div>
  );
}
