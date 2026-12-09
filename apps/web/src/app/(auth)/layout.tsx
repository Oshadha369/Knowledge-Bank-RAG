import type { ReactNode } from "react";
import { Suspense } from "react";
import { GuestOnly } from "@/features/auth";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-4 py-10">
      <p className="text-center font-heading text-2xl font-bold">Knowledge Bank</p>
      <Suspense>
        <GuestOnly>{children}</GuestOnly>
      </Suspense>
    </main>
  );
}
