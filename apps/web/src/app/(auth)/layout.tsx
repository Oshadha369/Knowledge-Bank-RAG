import type { ReactNode } from "react";
import { Suspense } from "react";
import { BrandMark } from "@/components/brand-mark";
import { GuestOnly } from "@/features/auth";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-4 py-10">
      <p className="flex flex-col items-center gap-2 font-heading text-2xl font-bold">
        <BrandMark className="size-20" />
        Knowledge Bank
      </p>
      <Suspense>
        <GuestOnly>{children}</GuestOnly>
      </Suspense>
    </main>
  );
}
