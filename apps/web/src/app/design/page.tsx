import type { Metadata } from "next";
import { DesignGallery } from "./design-gallery";

export const metadata: Metadata = { title: "Design gallery" };

export default function DesignPage() {
  return <DesignGallery />;
}
