"use client";

import { ChevronDown, Download, FolderInput, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Document } from "@/lib/api/types";
import { useDeleteDocument, useDownloadDocument } from "./document-queries";
import { MoveBookDialog } from "./move-book-dialog";
import { RenameBookDialog } from "./rename-book-dialog";

/** Everything you can do to one book, in one menu. */
export function BookActions({ document }: { document: Document }) {
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const download = useDownloadDocument();
  const remove = useDeleteDocument();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" aria-label={`Options for ${document.name}`}>
            Options <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem
            disabled={document.status === "uploading"}
            onSelect={() => download.mutate(document, { onError: (error) => notify.error(error) })}
          >
            <Download aria-hidden="true" /> Download
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setRenaming(true)}>
            <Pencil aria-hidden="true" /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setMoving(true)}>
            <FolderInput aria-hidden="true" /> Move to another shelf
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
            <Trash2 aria-hidden="true" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <RenameBookDialog document={document} open={renaming} onOpenChange={setRenaming} />
      <MoveBookDialog document={document} open={moving} onOpenChange={setMoving} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete "${document.name}"?`}
        description="This deletes the book with your highlights, notes and bookmarks in it. Questions you asked about it stay in your conversations, but its page links stop working. This can't be undone."
        confirmLabel="Delete book"
        destructive
        onConfirm={() =>
          remove.mutate(document.id, {
            onSuccess: () => notify.success(`"${document.name}" deleted`),
            onError: (error) => notify.error(error),
          })
        }
      />
    </>
  );
}
