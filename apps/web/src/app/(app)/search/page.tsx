import type { Metadata } from "next";
import { Suspense } from "react";
import { SearchResults } from "@/features/documents";

export const metadata: Metadata = { title: "Search results" };

export default function SearchPage() {
  return (
    <Suspense>
      <SearchResults />
    </Suspense>
  );
}
