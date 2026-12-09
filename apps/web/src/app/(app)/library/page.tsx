import type { Metadata } from "next";
import { LibraryView } from "@/features/shelves";

export const metadata: Metadata = { title: "Your library" };

export default function LibraryPage() {
  return <LibraryView />;
}
