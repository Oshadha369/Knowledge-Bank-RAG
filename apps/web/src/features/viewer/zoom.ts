export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 5;
export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5] as const;

/** The room around the page that "fit to width" leaves, in pixels, on each side. */
export const FIT_MARGIN = 16;

export type ZoomMode = "fit_width" | "custom";

export interface ZoomSetting {
  mode: ZoomMode;
  /** Used when `mode` is "custom". 1 means 100%. */
  value: number;
}

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** The scale that makes a page as wide as the room allows. */
export function fitWidthScale(availableWidth: number, pageWidth: number): number {
  if (pageWidth <= 0) return 1;
  return clampZoom((availableWidth - 2 * FIT_MARGIN) / pageWidth);
}

/** The next step up or down from the current zoom. Steps are skipped over, never repeated. */
export function stepZoom(current: number, direction: 1 | -1): number {
  const EPSILON = 0.005;
  if (direction === 1) return ZOOM_STEPS.find((step) => step > current + EPSILON) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((step) => step < current - EPSILON) ?? MIN_ZOOM;
}

export const formatZoom = (zoom: number) => `${Math.round(zoom * 100)}%`;

/**
 * Reads a page number from a link such as `?page=12`. Returns null for anything that is not a whole
 * number of 1 or more. A number past the end becomes the last page, so an old link still opens.
 */
export function parsePageParam(value: string | null, pageCount: number): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) return null;
  const page = Number(value);
  if (!Number.isSafeInteger(page) || page < 1) return null;
  return Math.min(page, Math.max(1, pageCount));
}
