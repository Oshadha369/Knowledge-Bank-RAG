"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { FormField } from "@/components/form-field";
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
import type { Document } from "@/lib/api/types";
import { useRenameDocument } from "./document-queries";

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give your book a name.")
    .max(200, "Please keep the name to 200 letters or fewer."),
});

function RenameForm({ document, onDone }: { document: Document; onDone: () => void }) {
  const rename = useRenameDocument();
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { name: document.name },
  });
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={form.handleSubmit(async (values) => {
        try {
          await rename.mutateAsync({ id: document.id, name: values.name });
          notify.success("Book renamed");
          onDone();
        } catch (error) {
          notify.error(error);
        }
      })}
    >
      <FormField id="book-name" label="Book name" error={form.formState.errors.name?.message}>
        {(control) => <Input {...control} autoComplete="off" {...form.register("name")} />}
      </FormField>
      <DialogFooter>
        <Button type="submit" disabled={rename.isPending}>
          {rename.isPending ? "Saving…" : "Save name"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Changes only the name shown in the library, never the file itself. */
export function RenameBookDialog({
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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename this book</DialogTitle>
          <DialogDescription>
            This changes the name you see here. Your file is not changed.
          </DialogDescription>
        </DialogHeader>
        <RenameForm document={document} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
