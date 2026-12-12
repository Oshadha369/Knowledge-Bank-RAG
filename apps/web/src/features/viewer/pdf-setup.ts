import { pdfjs } from "react-pdf";

// The reading work runs in a separate thread so a big book never freezes the page.
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();
