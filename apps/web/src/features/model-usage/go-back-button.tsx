"use client";

import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { canGoBackInApp } from "@/lib/in-app-history";

/**
 * Goes back to the screen the person came from, like the browser's own Back button. When no screen
 * of the app came before this one (it was opened directly), it leads to the library instead of
 * leaving the app.
 */
export function GoBackButton() {
  const router = useRouter();
  return (
    <Button
      variant="outline"
      onClick={() => {
        if (canGoBackInApp()) router.back();
        else router.push("/library");
      }}
    >
      <ArrowLeft aria-hidden="true" /> Go back
    </Button>
  );
}
