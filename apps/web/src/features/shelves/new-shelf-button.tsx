"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SHELF_COLORS } from "@/lib/palette";
import { ShelfFormDialog } from "./shelf-form-dialog";
import { useShelves } from "./shelf-queries";

export function NewShelfButton({
  variant = "default",
  className,
}: {
  variant?: "default" | "outline";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const count = useShelves().data?.length ?? 0;
  return (
    <>
      <Button variant={variant} className={className} onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" /> New shelf
      </Button>
      <ShelfFormDialog
        open={open}
        onOpenChange={setOpen}
        shelf={null}
        defaultColor={SHELF_COLORS[count % SHELF_COLORS.length] ?? "teal"}
      />
    </>
  );
}
