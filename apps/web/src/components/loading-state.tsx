import { Skeleton } from "@/components/ui/skeleton";

/** Placeholder rows while a list loads. Announced once as "Loading", not per row. */
export function ListSkeleton({ rows = 3, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-16 w-full rounded-lg" aria-hidden="true" />
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}
