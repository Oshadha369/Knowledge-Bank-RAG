"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useShelves } from "@/features/shelves";
import type { Document } from "@/lib/api/types";
import { SHELF_COLOR_CLASSES } from "@/lib/palette";
import { SHELF_ICONS } from "@/lib/shelf-icons";
import { cn } from "@/lib/utils";
import { useMoveDocument } from "./document-queries";

function MoveForm({ document, onDone }: { document: Document; onDone: () => void }) {
  const shelves = useShelves();
  const move = useMoveDocument();
  const [target, setTarget] = useState<string | null>(null);
  const others = (shelves.data ?? []).filter((shelf) => shelf.id !== document.shelf_id);

  if (shelves.isPending) return <p role="status">Loading your shelves…</p>;
  if (others.length === 0) {
    return <p>You have no other shelves yet. Make a new shelf first, then move this book to it.</p>;
  }

  return (
    <form
      className="grid gap-5"
      onSubmit={async (event) => {
        event.preventDefault();
        const chosen = others.find((shelf) => shelf.id === target);
        if (!chosen) return;
        try {
          await move.mutateAsync({ id: document.id, shelfId: chosen.id });
          notify.success(`Moved to "${chosen.name}"`);
          onDone();
        } catch (error) {
          notify.error(error);
        }
      }}
    >
      <fieldset className="grid gap-2">
        <legend className="mb-1 font-semibold">Move to</legend>
        {others.map((shelf) => {
          const Icon = SHELF_ICONS[shelf.icon];
          return (
            <label key={shelf.id} className="relative">
              <input
                type="radio"
                name="target-shelf"
                value={shelf.id}
                checked={target === shelf.id}
                onChange={() => setTarget(shelf.id)}
                className="peer sr-only"
              />
              <span className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border-2 border-border px-3 py-2 font-semibold peer-checked:border-foreground peer-checked:bg-secondary peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 hover:bg-accent">
                <Icon
                  className={cn("size-5", SHELF_COLOR_CLASSES[shelf.color].text)}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate">{shelf.name}</span>
                {target === shelf.id ? <Check className="size-5" aria-hidden="true" /> : null}
              </span>
            </label>
          );
        })}
      </fieldset>
      <DialogFooter>
        <Button type="submit" disabled={!target || move.isPending}>
          {move.isPending ? "Moving…" : "Move book"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function MoveBookDialog({
  document,
  open,
  onOpenChange,
}: {
  document: Document;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Move this book</DialogTitle>
          <DialogDescription>
            Pick the shelf it should be on. Your notes go with it.
          </DialogDescription>
        </DialogHeader>
        <MoveForm document={document} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
