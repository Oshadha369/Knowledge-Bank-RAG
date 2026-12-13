import { StickyNote } from "lucide-react";
import type { Highlight } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { highlightColor } from "./colors";

const percent = (fraction: number) => `${fraction * 100}%`;

/**
 * The highlights of one page, drawn over it. It never catches the pointer, so the text underneath can
 * still be selected; a click is matched to a highlight with `highlightAt`. Screen readers and the
 * keyboard use the list in the side panel instead.
 */
export function HighlightLayer({
  highlights,
  activeId,
}: {
  highlights: readonly Highlight[];
  activeId: string | null;
}) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 mix-blend-multiply">
      {highlights.map((highlight) =>
        highlight.rects.map((rect, index) => (
          <div
            key={`${highlight.id}-${index}`}
            data-highlight={highlight.id}
            className={cn(
              "absolute rounded-xs",
              highlightColor(highlight.color).fill,
              highlight.id === activeId && "outline-2 outline-foreground",
            )}
            style={{
              left: percent(rect.x),
              top: percent(rect.y),
              width: percent(rect.w),
              height: percent(rect.h),
            }}
          />
        )),
      )}
      {highlights.map((highlight) => {
        const last = highlight.rects[highlight.rects.length - 1];
        return highlight.note && last ? (
          <StickyNote
            key={highlight.id}
            className="absolute size-4 -translate-y-1/2 text-foreground"
            style={{ left: percent(Math.min(last.x + last.w, 0.96)), top: percent(last.y) }}
          />
        ) : null;
      })}
    </div>
  );
}

/** The highlight under a point given as page fractions. The newest one wins where they overlap. */
export function highlightAt(
  highlights: readonly Highlight[],
  page: number,
  x: number,
  y: number,
): Highlight | undefined {
  return [...highlights]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .reverse()
    .find(
      (highlight) =>
        highlight.page === page &&
        highlight.rects.some(
          (rect) => x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h,
        ),
    );
}
