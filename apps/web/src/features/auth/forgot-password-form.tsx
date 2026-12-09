"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { FormField } from "@/components/form-field";
import { notify } from "@/components/notify";
import { buttonVariants, Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getAuthAdapter } from "@/lib/auth/adapter";
import { AuthCard } from "./auth-card";
import { authLink } from "./auth-links";
import { forgotSchema } from "./schemas";

type Values = z.infer<typeof forgotSchema>;

export function ForgotPasswordForm() {
  const next = useSearchParams().get("next");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(forgotSchema),
    defaultValues: { email: "" },
  });
  const { errors, isSubmitting } = form.formState;

  async function onSubmit(values: Values) {
    try {
      await getAuthAdapter().requestPasswordReset(values.email);
      setSentTo(values.email.trim());
    } catch (error) {
      notify.error(error);
    }
  }

  if (sentTo) {
    return (
      <AuthCard
        title="Check your email"
        description={`If there is an account for ${sentTo}, we have sent a 6-number code to it.`}
      >
        <Link
          href={authLink("/reset-password", { email: sentTo, next })}
          className={buttonVariants({ size: "lg" })}
        >
          I have my code
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Forgot your password?"
      description="Enter your email and we will send you a code to choose a new one."
      footer={
        <p>
          <Link
            className="font-semibold text-primary underline"
            href={authLink("/sign-in", { next })}
          >
            Back to sign in
          </Link>
        </p>
      }
    >
      <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-5" noValidate>
        <FormField id="email" label="Email" error={errors.email?.message}>
          {(control) => (
            <Input {...control} type="email" autoComplete="email" {...form.register("email")} />
          )}
        </FormField>
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? "Sending…" : "Send code"}
        </Button>
      </form>
    </AuthCard>
  );
}
