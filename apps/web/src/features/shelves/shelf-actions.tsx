"use client";

import { ArrowDown, ArrowUp, ChevronDown, Pencil, Trash2 } from "lucide-react";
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
import type { Shelf } from "@/lib/api/types";
import { SHELF_COLORS } from "@/lib/palette";
import { booksLabel } from "./shelf-list";
import { ShelfFormDialog } from "./shelf-form-dialog";
import { useDeleteShelf, useMoveShelf, useShelves } from "./shelf-queries";

/** Everything you can do to one shelf, in one menu: change, move up or down, delete. */
export function ShelfActions({
  shelf,
  label = "Options",
  onDeleted,
}: {
  shelf: Shelf;
  label?: string;
  onDeleted?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const shelves = useShelves().data ?? [];
  const move = useMoveShelf();
  const remove = useDeleteShelf();
  const last = shelves.length - 1;

  function moveTo(position: number) {
    move.mutate({ id: shelf.id, position }, { onError: (error) => notify.error(error) });
  }

  function confirmDelete() {
    remove.mutate(shelf.id, {
      onSuccess: () => {
        notify.success(`Shelf "${shelf.name}" deleted`);
        onDeleted?.();
      },
      onError: (error) => notify.error(error),
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" aria-label={`${label} for ${shelf.name}`}>
            {label} <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            <Pencil aria-hidden="true" /> Change name or look
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={shelf.position <= 0}
            onSelect={() => moveTo(shelf.position - 1)}
          >
            <ArrowUp aria-hidden="true" /> Move up
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={shelf.position >= last}
            onSelect={() => moveTo(shelf.position + 1)}
          >
            <ArrowDown aria-hidden="true" /> Move down
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
            <Trash2 aria-hidden="true" /> Delete shelf
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ShelfFormDialog
        open={editing}
        onOpenChange={setEditing}
        shelf={shelf}
        defaultColor={SHELF_COLORS[0] ?? "teal"}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete "${shelf.name}"?`}
        description={
          shelf.document_count === 0
            ? "This shelf is empty. It will be removed."
            : `This shelf has ${booksLabel(shelf.document_count)}. Deleting the shelf deletes ${shelf.document_count === 1 ? "that book" : "all of them"} too, along with your highlights and notes. This can't be undone.`
        }
        confirmLabel="Delete shelf"
        destructive
        onConfirm={confirmDelete}
      />
    </>
  );
}
