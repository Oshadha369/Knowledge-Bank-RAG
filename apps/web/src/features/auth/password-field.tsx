"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** A password box with a "Show" button, so people can check what they typed. */
export function PasswordField({
  id,
  label,
  error,
  hint,
  autoComplete,
  registration,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  autoComplete: "current-password" | "new-password";
  registration: UseFormRegisterReturn;
}) {
  const [shown, setShown] = useState(false);
  return (
    <FormField id={id} label={label} error={error} hint={hint}>
      {(control) => (
        <div className="flex gap-2">
          <Input
            {...control}
            type={shown ? "text" : "password"}
            autoComplete={autoComplete}
            className="flex-1"
            {...registration}
          />
          <Button
            type="button"
            variant="outline"
            aria-label={shown ? "Hide password" : "Show password"}
            onClick={() => setShown((value) => !value)}
          >
            {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {shown ? "Hide" : "Show"}
          </Button>
        </div>
      )}
    </FormField>
  );
}
