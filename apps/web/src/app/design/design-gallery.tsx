"use client";

import { BookOpen, Plus, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { notify } from "@/components/notify";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api/client";
import {
  HIGHLIGHT_COLORS,
  HIGHLIGHT_COLOR_CLASSES,
  HIGHLIGHT_COLOR_LABELS,
  SHELF_COLORS,
  SHELF_COLOR_CLASSES,
  SHELF_COLOR_LABELS,
} from "@/lib/palette";
import { SHELF_ICON_KEYS, SHELF_ICONS, SHELF_ICON_LABELS } from "@/lib/shelf-icons";
import type { DocumentStatus } from "@/lib/api/types";
import { cn } from "@/lib/utils";

const STATUSES: DocumentStatus[] = ["uploading", "processing", "ready", "failed"];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`sec-${title}`} className="flex flex-col gap-4">
      <h2 id={`sec-${title}`} className="font-heading text-2xl font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function DesignGallery() {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const quota = new ApiError(429, "quota_exceeded", "x");

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-10 p-6 md:p-10">
      <PageHeader title="Design gallery" description="Every shared building block in one place." />

      <Section title="Buttons">
        <div className="flex flex-wrap gap-3">
          <Button>
            <Plus aria-hidden="true" /> New shelf
          </Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">
            <Trash2 aria-hidden="true" /> Delete
          </Button>
          <Button variant="link">Link</Button>
          <Button size="lg">Large</Button>
          <Button disabled>Disabled</Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline" size="icon" aria-label="Search your books">
                <Search aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Search your books</TooltipContent>
          </Tooltip>
        </div>
      </Section>

      <Section title="Form fields">
        <div className="grid max-w-md gap-4">
          <div className="grid gap-2">
            <Label htmlFor="g-name">Shelf name</Label>
            <Input id="g-name" placeholder="For example, Biology" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="g-notes">Note</Label>
            <Textarea id="g-notes" placeholder="Write a note" />
          </div>
        </div>
      </Section>

      <Section title="Shelf colors and icons">
        <ul className="flex flex-wrap gap-3">
          {SHELF_COLORS.map((color, index) => {
            const classes = SHELF_COLOR_CLASSES[color];
            const key = SHELF_ICON_KEYS[index % SHELF_ICON_KEYS.length] ?? "book";
            const Icon = SHELF_ICONS[key];
            return (
              <li
                key={color}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-4 py-3 font-semibold",
                  classes.tint,
                  classes.text,
                )}
              >
                <Icon className="size-6" aria-hidden="true" />
                {SHELF_COLOR_LABELS[color]} · {SHELF_ICON_LABELS[key]}
              </li>
            );
          })}
        </ul>
        <ul className="flex flex-wrap gap-3">
          {HIGHLIGHT_COLORS.map((color) => (
            <li
              key={color}
              className={cn("rounded-md px-4 py-2 text-foreground", HIGHLIGHT_COLOR_CLASSES[color])}
            >
              {HIGHLIGHT_COLOR_LABELS[color]} highlight
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Status and progress">
        <div className="flex flex-wrap gap-3">
          {STATUSES.map((status) => (
            <StatusBadge key={status} status={status} />
          ))}
          <Badge>Badge</Badge>
        </div>
        <Progress value={60} aria-label="Upload progress" className="max-w-md" />
      </Section>

      <Section title="Dialogs, menus and messages">
        <div className="flex flex-wrap gap-3">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Open dialog</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Rename shelf</DialogTitle>
                <DialogDescription>Choose a name you will recognise.</DialogDescription>
              </DialogHeader>
              <Input aria-label="Shelf name" defaultValue="Biology" />
              <DialogFooter>
                <Button>Save</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Button variant="outline" onClick={() => setConfirmOpen(true)}>
            Delete a shelf…
          </Button>
          <ConfirmDialog
            open={confirmOpen}
            onOpenChange={setConfirmOpen}
            title="Delete this shelf?"
            description="The books on it will be deleted too. This can't be undone."
            confirmLabel="Delete shelf"
            destructive
            onConfirm={() => notify.success("Shelf deleted")}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">More actions</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem>Rename</DropdownMenuItem>
              <DropdownMenuItem>Move</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" onClick={() => notify.success("Saved")}>
            Show message
          </Button>
          <Button variant="outline" onClick={() => notify.error(quota)}>
            Show error message
          </Button>
        </div>
      </Section>

      <Section title="Empty, loading and error views">
        <EmptyState
          icon={BookOpen}
          title="This shelf is empty"
          description="Add your first book and it will appear here."
          action={
            <Button>
              <Plus aria-hidden="true" /> Add a book
            </Button>
          }
        />
        <ListSkeleton rows={2} label="Loading your books" />
        <ErrorState
          error={new ApiError(0, "network_error", "x")}
          onRetry={() => notify.info("Trying again")}
        />
      </Section>
    </main>
  );
}
