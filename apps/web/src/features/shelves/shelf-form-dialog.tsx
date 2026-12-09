"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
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
import { ApiError } from "@/lib/api/client";
import { friendlyMessage } from "@/lib/api/error-messages";
import type { Shelf, ShelfColor, ShelfIcon } from "@/lib/api/types";
import { SHELF_COLORS, SHELF_COLOR_CLASSES, SHELF_COLOR_LABELS } from "@/lib/palette";
import { SHELF_ICONS, SHELF_ICON_KEYS, SHELF_ICON_LABELS } from "@/lib/shelf-icons";
import { cn } from "@/lib/utils";
import { useCreateShelf, useUpdateShelf } from "./shelf-queries";

const isColor = (value: unknown): value is ShelfColor =>
  typeof value === "string" && (SHELF_COLORS as readonly string[]).includes(value);
const isIcon = (value: unknown): value is ShelfIcon =>
  typeof value === "string" && (SHELF_ICON_KEYS as readonly string[]).includes(value);

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give your shelf a name.")
    .max(80, "Please keep the name to 80 letters or fewer."),
  color: z.custom<ShelfColor>(isColor),
  icon: z.custom<ShelfIcon>(isIcon),
});
type FormValues = z.infer<typeof schema>;

const PICK_BASE =
  "flex min-h-11 min-w-11 cursor-pointer items-center gap-2 rounded-md border-2 border-border bg-background px-3 py-2 font-semibold peer-checked:border-foreground peer-checked:bg-secondary peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 hover:bg-accent";

function ShelfFormFields({
  shelf,
  defaultColor,
  onDone,
}: {
  shelf: Shelf | null;
  defaultColor: ShelfColor;
  onDone: () => void;
}) {
  const router = useRouter();
  const create = useCreateShelf();
  const update = useUpdateShelf();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: shelf?.name ?? "",
      color: shelf?.color ?? defaultColor,
      icon: shelf?.icon ?? "book",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const color = useWatch({ control: form.control, name: "color" });
  const icon = useWatch({ control: form.control, name: "icon" });

  async function onSubmit(values: FormValues) {
    try {
      if (shelf) {
        await update.mutateAsync({ id: shelf.id, update: values });
        notify.success("Shelf saved");
        onDone();
      } else {
        const created = await create.mutateAsync(values);
        notify.success(`Shelf "${created.name}" created`);
        onDone();
        router.push(`/shelves/${created.id}`);
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === "shelf_name_taken") {
        form.setError("name", { message: friendlyMessage(error) });
      } else {
        notify.error(error);
      }
    }
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-5" noValidate>
      <div className="grid gap-2">
        <Label htmlFor="shelf-name">Shelf name</Label>
        <Input
          id="shelf-name"
          autoComplete="off"
          placeholder="For example, Biology"
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? "shelf-name-error" : undefined}
          {...form.register("name")}
        />
        {errors.name ? (
          <p id="shelf-name-error" role="alert" className="font-semibold text-destructive">
            {errors.name.message}
          </p>
        ) : null}
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-1 font-semibold">Color</legend>
        <div className="flex flex-wrap gap-2">
          {SHELF_COLORS.map((option) => (
            <label key={option} className="relative">
              <input
                type="radio"
                name="shelf-color"
                value={option}
                checked={color === option}
                onChange={() => form.setValue("color", option)}
                className="peer sr-only"
              />
              <span className={PICK_BASE}>
                <span
                  className={cn("size-5 rounded-full", SHELF_COLOR_CLASSES[option].bg)}
                  aria-hidden="true"
                />
                {SHELF_COLOR_LABELS[option]}
                {color === option ? <Check className="size-4" aria-hidden="true" /> : null}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="mb-1 font-semibold">Icon</legend>
        <div className="flex flex-wrap gap-2">
          {SHELF_ICON_KEYS.map((option) => {
            const Icon = SHELF_ICONS[option];
            return (
              <label key={option} className="relative">
                <input
                  type="radio"
                  name="shelf-icon"
                  value={option}
                  checked={icon === option}
                  onChange={() => form.setValue("icon", option)}
                  className="peer sr-only"
                />
                <span className={PICK_BASE}>
                  <Icon
                    className={cn("size-5", SHELF_COLOR_CLASSES[color].text)}
                    aria-hidden="true"
                  />
                  {SHELF_ICON_LABELS[option]}
                  {icon === option ? <Check className="size-4" aria-hidden="true" /> : null}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <DialogFooter>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : shelf ? "Save changes" : "Create shelf"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Create a shelf (shelf = null) or change one. The form starts fresh each time it opens. */
export function ShelfFormDialog({
  open,
  onOpenChange,
  shelf,
  defaultColor,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shelf: Shelf | null;
  defaultColor: ShelfColor;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{shelf ? "Change this shelf" : "New shelf"}</DialogTitle>
          <DialogDescription>
            {shelf
              ? "Rename it, or pick a new color and icon."
              : "A shelf holds books on one subject. Name it and pick a look."}
          </DialogDescription>
        </DialogHeader>
        <ShelfFormFields
          shelf={shelf}
          defaultColor={defaultColor}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
