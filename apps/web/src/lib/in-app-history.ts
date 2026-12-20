"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

// How many screens of the app were shown in this tab since it loaded. More than one means a
// screen of the app came before this one, so the browser's Back stays inside the app.
// (A page opened straight from outside, or after a reload, counts as one and leads to the
// library instead of out of the app.)
let screensShown = 0;

export function canGoBackInApp(): boolean {
  return screensShown > 1;
}

/** Renders nothing; counts the screens as the address changes. Mounted once in the app shell. */
export function RouteTracker() {
  const pathname = usePathname();
  useEffect(() => {
    screensShown += 1;
  }, [pathname]);
  return null;
}
