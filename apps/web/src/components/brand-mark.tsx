import Image from "next/image";
import { cn } from "@/lib/utils";

/** The tree logo. Decorative: the app's name is always written beside it. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <Image src="/logo.png" alt="" width={40} height={40} className={cn("size-10", className)} />
  );
}
