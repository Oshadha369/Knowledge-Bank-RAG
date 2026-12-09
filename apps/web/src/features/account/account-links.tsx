"use client";

import { LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useSignOut } from "@/features/auth";
import { cn } from "@/lib/utils";

/** "Your account" and "Sign out", always at the bottom of the sidebar. */
export function AccountLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const signOut = useSignOut();
  const current = pathname === "/account";
  return (
    <div className="flex flex-col gap-1 border-t border-border pt-3">
      <Link
        href="/account"
        onClick={onNavigate}
        aria-current={current ? "page" : undefined}
        className={cn(
          "flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-base outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring",
          current && "bg-secondary font-semibold text-secondary-foreground",
        )}
      >
        <UserRound className="size-5" aria-hidden="true" />
        Your account
      </Link>
      <Button variant="ghost" className="justify-start px-3" onClick={() => void signOut()}>
        <LogOut aria-hidden="true" /> Sign out
      </Button>
    </div>
  );
}
