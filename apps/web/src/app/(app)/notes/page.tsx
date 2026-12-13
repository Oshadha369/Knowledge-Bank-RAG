import type { Metadata } from "next";
import { NotesView } from "@/features/annotations";

export const metadata: Metadata = { title: "Your notes" };

export default function NotesPage() {
  return <NotesView />;
}
