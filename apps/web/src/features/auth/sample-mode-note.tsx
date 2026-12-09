import { Info } from "lucide-react";
import { isMockMode } from "@/lib/env";
import { SAMPLE_ACCOUNT, SAMPLE_MODE_CODE } from "@/lib/auth/sample-mode";

/** In sample mode only: tells the person how to try the screen, since no real email or account exists. */
export function SampleModeNote({ kind }: { kind: "sign-in" | "code" }) {
  if (!isMockMode) return null;
  return (
    <p className="flex gap-2 rounded-md bg-info-tint p-3 text-info">
      <Info className="mt-1 size-5 shrink-0" aria-hidden="true" />
      <span>
        <strong>Sample mode.</strong>{" "}
        {kind === "sign-in"
          ? `To look around, sign in with ${SAMPLE_ACCOUNT.email} and the password ${SAMPLE_ACCOUNT.password}, or create an account.`
          : `No email is sent. Your code is ${SAMPLE_MODE_CODE}.`}
      </span>
    </p>
  );
}
