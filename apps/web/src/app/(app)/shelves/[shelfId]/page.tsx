import type { Metadata } from "next";
import { ShelfBooks } from "@/features/documents";
import { ShelfView } from "@/features/shelves";

export const metadata: Metadata = { title: "Shelf" };

export default async function ShelfPage({ params }: { params: Promise<{ shelfId: string }> }) {
  const { shelfId } = await params;
  return (
    <ShelfView shelfId={shelfId}>
      <ShelfBooks shelfId={shelfId} />
    </ShelfView>
  );
}
