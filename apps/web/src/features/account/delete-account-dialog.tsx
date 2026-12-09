"use client";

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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDeleteAccount } from "./account-queries";

const WORD = "DELETE" as const;

/** Deleting an account needs the person to type DELETE, so it can never happen by accident. */
export function DeleteAccountDialog({
  open,
  onOpenChange,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const [typed, setTyped] = useState("");
  const remove = useDeleteAccount();

  function close(next: boolean) {
    if (!next) setTyped("");
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete your account?</DialogTitle>
          <DialogDescription>
            This deletes your shelves, books, highlights, notes and conversations for good. It
            can&apos;t be undone. You can download your data first.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="delete-confirm">Type {WORD} to confirm</Label>
          <Input
            id="delete-confirm"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Keep my account
          </Button>
          <Button
            variant="destructive"
            disabled={typed !== WORD || remove.isPending}
            onClick={() =>
              remove.mutate(WORD, {
                onSuccess: () => {
                  close(false);
                  onDeleted();
                },
                onError: (error) => notify.error(error),
              })
            }
          >
            {remove.isPending ? "Deleting…" : "Delete my account"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
