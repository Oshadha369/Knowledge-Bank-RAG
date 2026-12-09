"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { FormField } from "@/components/form-field";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { friendlyMessage } from "@/lib/api/error-messages";
import { getAuthAdapter } from "@/lib/auth/adapter";
import { AuthError } from "@/lib/auth/errors";
import { AuthCard } from "./auth-card";
import { authLink } from "./auth-links";
import { PasswordField } from "./password-field";
import { SampleModeNote } from "./sample-mode-note";
import { MIN_PASSWORD_LENGTH, resetSchema } from "./schemas";

type Values = z.infer<typeof resetSchema>;

export function ResetPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next");
  const form = useForm<Values>({
    resolver: zodResolver(resetSchema),
    defaultValues: { email: params.get("email") ?? "", code: "", password: "" },
  });
  const { errors, isSubmitting } = form.formState;

  async function onSubmit(values: Values) {
    try {
      await getAuthAdapter().resetPassword(values);
      notify.success("Your password was changed. Please sign in.");
      router.push(authLink("/sign-in", { next }));
    } catch (error) {
      if (error instanceof AuthError && error.code === "invalid_code") {
        form.setError("code", { message: friendlyMessage(error) });
      } else {
        notify.error(error);
      }
    }
  }

  return (
    <AuthCard
      title="Choose a new password"
      description="Enter the code we emailed you and a new password."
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
      <SampleModeNote kind="code" />
      <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-5" noValidate>
        <FormField id="email" label="Email" error={errors.email?.message}>
          {(control) => (
            <Input {...control} type="email" autoComplete="email" {...form.register("email")} />
          )}
        </FormField>
        <FormField id="code" label="Code from your email" error={errors.code?.message}>
          {(control) => (
            <Input
              {...control}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              {...form.register("code")}
            />
          )}
        </FormField>
        <PasswordField
          id="password"
          label="New password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
          error={errors.password?.message}
          registration={form.register("password")}
        />
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : "Change password"}
        </Button>
      </form>
    </AuthCard>
  );
}
