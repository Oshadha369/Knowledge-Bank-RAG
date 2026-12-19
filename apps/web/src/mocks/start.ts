import { setAuthAdapter } from "@/lib/auth/adapter";
import { createMockAuthAdapter } from "./auth/mock-adapter";
import { worker } from "./browser";
import { installWindowControls } from "./window-controls";

let started: Promise<void> | undefined;

/** Starts the mock API in the browser. Safe to call more than once. */
export function startMocking(): Promise<void> {
  started ??= (async () => {
    installWindowControls();
    setAuthAdapter(createMockAuthAdapter());
    await worker.start({ onUnhandledFrame: "bypass", quiet: true });
  })();
  return started;
}
