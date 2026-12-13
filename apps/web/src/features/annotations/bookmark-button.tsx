"use client";

import { Bookmark as BookmarkIcon, BookmarkCheck } from "lucide-react";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import { useAddBookmark, useBookmarks, useDeleteBookmark } from "./annotation-queries";

/** Marks or unmarks the page on screen. */
export function BookmarkButton({ documentId, page }: { documentId: string; page: number }) {
  const bookmarks = useBookmarks(documentId);
  const add = useAddBookmark(documentId);
  const remove = useDeleteBookmark(documentId);
  const current = bookmarks.data?.find((bookmark) => bookmark.page === page);
  const onError = (error: unknown) => notify.error(error);

  return (
    <Button
      variant={current ? "secondary" : "outline"}
      aria-pressed={current !== undefined}
      disabled={!bookmarks.data || add.isPending || remove.isPending}
      onClick={() =>
        current ? remove.mutate(current.id, { onError }) : add.mutate(page, { onError })
      }
    >
      {current ? <BookmarkCheck aria-hidden="true" /> : <BookmarkIcon aria-hidden="true" />}
      Bookmark
    </Button>
  );
}
