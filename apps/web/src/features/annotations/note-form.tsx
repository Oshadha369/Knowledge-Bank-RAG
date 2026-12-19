"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useDraft } from "./drafts";

const schema = z.object({
  title: z.string().trim().max(120, "Keep the title under 120 characters."),
  content: z
    .string()
    .trim()
    .min(1, "Write something first.")
    .max(20_000, "That note is too long. Split it into two."),
});

export type NoteValues = z.infer<typeof schema>;

/** Writes or edits one note. What was typed stays if saving fails. */
export function NoteForm({
  id,
  initial,
  onSave,
  onCancel,
}: {
  id: string;
  initial?: NoteValues;
  onSave: (values: NoteValues) => Promise<unknown>;
  onCancel: () => void;
}) {
  const draft = useDraft<NoteValues>(id);
  const [start] = useState(() => draft.read() ?? initial ?? { title: "", content: "" });
  const form = useForm<NoteValues>({ resolver: zodResolver(schema), defaultValues: start });
  const { errors, isSubmitting } = form.formState;

  // Keep what is typed, in case the panel is redrawn before it is saved.
  useEffect(() => {
    draft.keep(form.getValues());
    return form.subscribe({
      formState: { values: true },
      callback: ({ values }) => draft.keep(values),
    });
  }, [draft, form]);

  return (
    <form
      noValidate
      className="flex flex-col gap-3 rounded-lg border-2 border-border p-3"
      onSubmit={(event) =>
        void form.handleSubmit(async (values) => {
          // The caller reports the failure; the form just stays open with the text in it.
          await onSave(values).then(draft.drop, () => undefined);
        })(event)
      }
    >
      <FormField id={`${id}-title`} label="Title (optional)" error={errors.title?.message}>
        {(control) => <Input {...control} {...form.register("title")} autoComplete="off" />}
      </FormField>
      <FormField id={`${id}-content`} label="Note" error={errors.content?.message}>
        {(control) => <Textarea {...control} {...form.register("content")} autoFocus />}
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : "Save note"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            draft.drop();
            onCancel();
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
