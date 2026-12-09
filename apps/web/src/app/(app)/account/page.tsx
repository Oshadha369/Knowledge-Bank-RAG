import type { Metadata } from "next";
import { AccountView } from "@/features/account";

export const metadata: Metadata = { title: "Your account" };

export default function AccountPage() {
  return <AccountView />;
}
