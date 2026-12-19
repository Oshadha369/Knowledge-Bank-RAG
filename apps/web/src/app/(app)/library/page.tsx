import type { Metadata } from "next";
import { GettingStarted } from "@/features/guide";
import { LibraryView } from "@/features/shelves";

export const metadata: Metadata = { title: "Your library" };

export default function LibraryPage() {
  return <LibraryView guide={<GettingStarted />} />;
}
