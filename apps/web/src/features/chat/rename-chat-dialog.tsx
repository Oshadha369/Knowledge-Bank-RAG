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
import type { Chat } from "@/lib/api/types";
import { useRenameChat } from "./chat-queries";

const schema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Give the conversation a name.")
    .max(120, "Please keep the name to 120 letters or fewer."),
});
type FormValues = z.infer<typeof schema>;

function RenameForm({ chat, onDone }: { chat: Chat; onDone: () => void }) {
  const rename = useRenameChat();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { title: chat.title },
  });
  const { errors, isSubmitting } = form.formState;

  async function onSubmit({ title }: FormValues) {
    try {
      await rename.mutateAsync({ id: chat.id, title });
      onDone();
    } catch (error) {
      notify.error(error);
    }
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-5" noValidate>
      <FormField id="chat-title" label="Name" error={errors.title?.message}>
        {(control) => <Input {...control} autoComplete="off" {...form.register("title")} />}
      </FormField>
      <DialogFooter>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : "Save name"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RenameChatDialog({
  chat,
  onClose,
  onCloseAutoFocus,
}: {
  /** The conversation being renamed, or null when the dialog is closed. */
  chat: Chat | null;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  return (
    <Dialog open={chat !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>Rename this conversation</DialogTitle>
          <DialogDescription>Choose a name you will recognise later.</DialogDescription>
        </DialogHeader>
        {chat ? <RenameForm chat={chat} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}
