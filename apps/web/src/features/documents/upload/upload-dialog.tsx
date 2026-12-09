"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, FilePlus2, Loader2, Upload, X } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { useProfile } from "@/features/account";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { addFiles, cancelUpload, dismissUpload, retryUpload } from "./uploader";
import { useUploads, type UploadItem } from "./upload-store";
import { ACCEPT, SUPPORTED_KINDS } from "./validate-file";

function statusText(item: UploadItem): string {
  switch (item.status) {
    case "waiting":
      return "Waiting";
    case "uploading":
      return `Uploading… ${item.progress}%`;
    case "finishing":
      return "Almost done…";
    case "done":
      return "Added. It is being read now.";
    case "failed":
    case "rejected":
      return `Not added. ${item.message ?? ""}`.trim();
  }
}

function Row({ item }: { item: UploadItem }) {
  const active =
    item.status === "waiting" || item.status === "uploading" || item.status === "finishing";
  const Icon =
    item.status === "done"
      ? CircleCheck
      : item.status === "failed" || item.status === "rejected"
        ? CircleAlert
        : Loader2;
  return (
    <li className="flex flex-col gap-2 rounded-md border-2 border-border p-3">
      <div className="flex items-start gap-3">
        <Icon
          className={cn(
            "mt-1 size-5 shrink-0",
            item.status === "done" && "text-success",
            (item.status === "failed" || item.status === "rejected") && "text-destructive",
            active && item.status !== "waiting" && "animate-spin motion-reduce:animate-none",
          )}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <p className="font-semibold [overflow-wrap:anywhere]">{item.fileName}</p>
          <p className="text-muted-foreground">{formatBytes(item.size)}</p>
          <p
            className={cn(
              item.status === "rejected" || item.status === "failed" ? "text-destructive" : "",
            )}
          >
            {statusText(item)}
          </p>
        </div>
      </div>
      {item.status === "uploading" ? (
        <Progress value={item.progress} aria-label={`Uploading ${item.fileName}`} />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {item.status === "failed" ? (
          <Button variant="secondary" onClick={() => retryUpload(item.id)}>
            Try again
          </Button>
        ) : null}
        {active ? (
          <Button variant="outline" onClick={() => cancelUpload(item.id)}>
            <X aria-hidden="true" /> Cancel <span className="sr-only">{item.fileName}</span>
          </Button>
        ) : (
          <Button variant="outline" onClick={() => dismissUpload(item.id)}>
            <X aria-hidden="true" /> {item.status === "done" ? "Hide" : "Remove"}{" "}
            <span className="sr-only">{item.fileName}</span>
          </Button>
        )}
      </div>
    </li>
  );
}

function UploadBody({ shelfId }: { shelfId: string }) {
  const queryClient = useQueryClient();
  const profile = useProfile();
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const all = useUploads((state) => state.items);
  const items = all.filter((item) => item.shelfId === shelfId);
  const finished = items.filter((item) => item.status === "done").length;
  const busy = items.some((item) => ["waiting", "uploading", "finishing"].includes(item.status));

  async function take(files: File[]) {
    if (files.length === 0) return;
    // Fresh numbers, so storage left is right even if other books were just added or deleted.
    const latest = (await profile.refetch()).data;
    if (!latest) {
      notify.error(profile.error);
      return;
    }
    addFiles(
      shelfId,
      files,
      {
        maxFileBytes: latest.max_file_size_bytes,
        remainingBytes: latest.storage_limit_bytes - latest.storage_used_bytes,
      },
      () => void queryClient.invalidateQueries(),
    );
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void take([...event.dataTransfer.files]);
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex flex-col items-center gap-3 rounded-lg border-2 border-dashed p-6 text-center",
          dragging ? "border-primary bg-secondary" : "border-border",
        )}
      >
        <Upload className="size-8 text-primary" aria-hidden="true" />
        <p className="font-semibold">{dragging ? "Drop your books here" : "Drag books here"}</p>
        <p className="text-muted-foreground">or</p>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept={ACCEPT}
          aria-label="Choose books from your computer"
          onChange={(event) => {
            void take([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
        <Button size="lg" onClick={() => picker.current?.click()}>
          <FilePlus2 aria-hidden="true" /> Choose books
        </Button>
        <p className="text-muted-foreground">
          {SUPPORTED_KINDS}.
          {profile.data ? ` Up to ${formatBytes(profile.data.max_file_size_bytes)} each.` : ""}
        </p>
      </div>

      {items.length > 0 ? (
        <>
          <p role="status" className="font-semibold">
            {finished} of {items.length} added{busy ? "…" : ""}
          </p>
          <ul className="flex flex-col gap-3">
            {items.map((item) => (
              <Row key={item.id} item={item} />
            ))}
          </ul>
          {busy ? (
            <p className="text-muted-foreground">
              You can close this window. Your books keep uploading and appear on the shelf.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** "Add books": opens a window to drop or pick files for one shelf. */
export function AddBooksButton({
  shelfId,
  shelfName,
  variant = "default",
}: {
  shelfId: string;
  shelfName: string;
  variant?: "default" | "outline";
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant={variant}>
          <FilePlus2 aria-hidden="true" /> Add books
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add books to {shelfName}</DialogTitle>
          <DialogDescription>
            Choose one or many. We read each one so you can ask about it.
          </DialogDescription>
        </DialogHeader>
        <UploadBody shelfId={shelfId} />
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Done</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
