import type { Metadata } from "next";
import { Suspense } from "react";
import { BookViewer } from "@/features/viewer";

export const metadata: Metadata = { title: "Reading" };

export default async function DocumentPage({
  params,
}: {
  params: Promise<{ documentId: string }>;
}) {
  const { documentId } = await params;
  return (
    <Suspense>
      <BookViewer documentId={documentId} />
    </Suspense>
  );
}
