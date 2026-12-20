import type { Metadata } from "next";
import { ModelUsageView } from "@/features/model-usage";

export const metadata: Metadata = { title: "AI usage" };

export default function AiUsagePage() {
  return <ModelUsageView />;
}
