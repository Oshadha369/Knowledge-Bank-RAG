"use client";

import { BookOpen, RotateCcw } from "lucide-react";
import Link from "next/link";
import { notify } from "@/components/notify";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import type { Document } from "@/lib/api/types";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";
import { BookActions } from "./book-actions";
import type { BookLayout } from "./book-view-store";
import { useRetryDocument } from "./document-queries";
import { fileKind } from "./file-types";
import { useUploadFor } from "./upload/upload-store";

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function details(document: Document): string {
  const parts = [fileKind(document.mime_type).label, formatBytes(document.size_bytes)];
  if (document.page_count)
    parts.push(document.page_count === 1 ? "1 page" : `${document.page_count} pages`);
  return parts.join(" · ");
}

/** One book as a card or a row. Its status is always written out, never only a color. */
export function BookItem({
  document,
  layout,
  shelf,
}: {
  document: Document;
  layout: BookLayout;
  /** Shown in search results, where books from many shelves mix. */
  shelf?: { id: string; name: string } | undefined;
}) {
  const retry = useRetryDocument();
  const sending = useUploadFor(document.id);
  const Icon = fileKind(document.mime_type).icon;
  const list = layout === "list";

  return (
    <li
      className={cn(
        "flex gap-3 rounded-lg border-2 border-border p-4",
        list ? "flex-col sm:flex-row sm:items-center" : "flex-col",
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground">
          <Icon className="size-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3
            title={document.name}
            className="line-clamp-2 font-heading text-lg font-semibold [overflow-wrap:anywhere]"
          >
            {document.status === "ready" ? (
              <Link href={`/documents/${document.id}`} className="hover:underline">
                {document.name}
              </Link>
            ) : (
              document.name
            )}
          </h3>
          <p className="text-muted-foreground">{details(document)}</p>
          <p className="text-muted-foreground">
            Added {DATE.format(new Date(document.created_at))}
          </p>
          {shelf ? (
            <p>
              On shelf{" "}
              <Link href={`/shelves/${shelf.id}`} className="font-semibold text-primary underline">
                {shelf.name}
              </Link>
            </p>
          ) : null}
        </div>
      </div>

      <div className={cn("flex flex-col gap-2", list ? "sm:w-64 sm:items-end" : "")}>
        <StatusBadge status={document.status} />
        {document.status === "uploading" && sending ? (
          <Progress value={sending.progress} aria-label={`Uploading ${document.name}`} />
        ) : null}
        {document.status === "uploading" && !sending ? (
          <p className="text-muted-foreground">
            This upload didn&apos;t finish. Delete it and add the book again.
          </p>
        ) : null}
        {document.status === "failed" ? (
          <p className="text-destructive">
            {document.error_message ?? "We couldn't read this book."}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {document.status === "ready" ? (
            <Button asChild>
              <Link href={`/documents/${document.id}`} aria-label={`Open ${document.name}`}>
                <BookOpen aria-hidden="true" /> Open
              </Link>
            </Button>
          ) : null}
          {document.status === "failed" ? (
            <Button
              variant="secondary"
              disabled={retry.isPending}
              aria-label={`Try again: ${document.name}`}
              onClick={() =>
                retry.mutate(document.id, {
                  onSuccess: () => notify.info("Reading your book again"),
                  onError: (error) => notify.error(error),
                })
              }
            >
              <RotateCcw aria-hidden="true" /> {retry.isPending ? "Starting…" : "Try again"}
            </Button>
          ) : null}
          <BookActions document={document} />
        </div>
      </div>
    </li>
  );
}
