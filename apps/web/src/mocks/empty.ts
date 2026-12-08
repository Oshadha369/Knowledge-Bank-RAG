// Stands in for `msw/browser` when Next.js builds the server copy of the app, where the real
// module cannot load. Nothing calls it there: the mock only starts in the browser.
export function setupWorker(): never {
  throw new Error("The mock API can only run in the browser.");
}
