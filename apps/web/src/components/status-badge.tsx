import { CircleAlert, CircleCheck, Loader2, UploadCloud, type LucideIcon } from "lucide-react";
import type { DocumentStatus } from "@/lib/api/types";
import { cn } from "@/lib/utils";

// Status is shown with an icon and words, never colour alone.
const STATUS: Record<
  DocumentStatus,
  { label: string; icon: LucideIcon; className: string; spin?: boolean }
> = {
  uploading: { label: "Uploading", icon: UploadCloud, className: "bg-info-tint text-info" },
  processing: {
    label: "Reading your book…",
    icon: Loader2,
    className: "bg-warning-tint text-warning",
    spin: true,
  },
  ready: { label: "Ready", icon: CircleCheck, className: "bg-success-tint text-success" },
  failed: {
    label: "Couldn't read this book",
    icon: CircleAlert,
    className: "bg-destructive/10 text-destructive",
  },
};

export function StatusBadge({ status }: { status: DocumentStatus }) {
  const { label, icon: Icon, className, spin } = STATUS[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold",
        className,
      )}
    >
      <Icon
        className={cn("size-4", spin && "animate-spin motion-reduce:animate-none")}
        aria-hidden="true"
      />
      {label}
    </span>
  );
}
