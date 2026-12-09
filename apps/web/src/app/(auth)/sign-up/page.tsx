import type { Metadata } from "next";
import { Suspense } from "react";
import { SignUpForm } from "@/features/auth";

export const metadata: Metadata = { title: "Create your account" };

export default function Page() {
  return (
    <Suspense>
      <SignUpForm />
    </Suspense>
  );
}
