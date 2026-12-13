"use client";

import { Library } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ErrorState } from "@/components/error-state";
import { ListSkeleton } from "@/components/loading-state";
import { SHELF_COLOR_CLASSES } from "@/lib/palette";
import { SHELF_ICONS } from "@/lib/shelf-icons";
import { cn } from "@/lib/utils";
import { NewShelfButton } from "./new-shelf-button";
import { useShelves } from "./shelf-queries";

const ITEM =
  "flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-base outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring";
const CURRENT = "bg-secondary font-semibold text-secondary-foreground";

/** The shelf list in the sidebar. Always one click from any shelf. */
export function ShelfNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const shelves = useShelves();

  return (
    <nav aria-label="Your shelves" className="flex min-h-60 flex-1 flex-col gap-3">
      <Link
        href="/library"
        onClick={onNavigate}
        aria-current={pathname === "/library" ? "page" : undefined}
        className={cn(ITEM, "font-semibold", pathname === "/library" && CURRENT)}
      >
        <Library className="size-5" aria-hidden="true" />
        All shelves
      </Link>

      {/* Scrolls only once it holds links: a scrolling box with nothing to focus is a keyboard trap. */}
      <div
        className={cn(
          "min-h-0 flex-1",
          shelves.data?.length ? "overflow-y-auto" : "overflow-hidden",
        )}
      >
        {shelves.isPending ? <ListSkeleton rows={4} label="Loading your shelves" /> : null}
        {shelves.isError ? (
          <ErrorState
            title="Couldn't load shelves"
            error={shelves.error}
            onRetry={() => void shelves.refetch()}
          />
        ) : null}
        {shelves.data && shelves.data.length === 0 ? (
          <p className="px-3 text-muted-foreground">No shelves yet. Make your first one below.</p>
        ) : null}
        {shelves.data ? (
          <ul className="flex flex-col gap-1">
            {shelves.data.map((shelf) => {
              const href = `/shelves/${shelf.id}`;
              const current = pathname === href;
              const Icon = SHELF_ICONS[shelf.icon];
              return (
                <li key={shelf.id}>
                  <Link
                    href={href}
                    onClick={onNavigate}
                    aria-current={current ? "page" : undefined}
                    className={cn(ITEM, current && CURRENT)}
                  >
                    <Icon
                      className={cn("size-5 shrink-0", SHELF_COLOR_CLASSES[shelf.color].text)}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{shelf.name}</span>
                    <span className="text-sm text-muted-foreground">
                      <span className="sr-only">Books: </span>
                      {shelf.document_count}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      <NewShelfButton variant="outline" className="w-full" />
    </nav>
  );
}
