"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { friendlyMessage } from "@/lib/api/error-messages";
import { getAuthAdapter } from "@/lib/auth/adapter";
import { AuthError } from "@/lib/auth/errors";
import { useSession } from "@/lib/auth/session-store";
import { AuthCard } from "./auth-card";
import { authLink } from "./auth-links";
import { GoogleButton } from "./google-button";
import { PasswordField } from "./password-field";
import { SampleModeNote } from "./sample-mode-note";
import { signInSchema } from "./schemas";

type Values = z.infer<typeof signInSchema>;

export function SignInForm() {
  const next = useSearchParams().get("next");
  const expired = useSearchParams().get("expired") === "1";
  const [problem, setProblem] = useState<{ message: string; unverifiedEmail?: string } | null>(
    null,
  );
  const form = useForm<Values>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "" },
  });
  const { errors, isSubmitting } = form.formState;

  async function onSubmit(values: Values) {
    setProblem(null);
    try {
      // The screen's guard sends the person on once the session is set.
      useSession.getState().setSession(await getAuthAdapter().signIn(values));
    } catch (error) {
      setProblem({
        message: friendlyMessage(error),
        ...(error instanceof AuthError && error.code === "email_not_verified"
          ? { unverifiedEmail: values.email }
          : {}),
      });
    }
  }

  return (
    <AuthCard
      title="Sign in"
      description="Welcome back to your library."
      footer={
        <>
          <p>
            New here?{" "}
            <Link
              className="font-semibold text-primary underline"
              href={authLink("/sign-up", { next })}
            >
              Create an account
            </Link>
          </p>
          <p>
            <Link
              className="font-semibold text-primary underline"
              href={authLink("/forgot-password", { next })}
            >
              Forgot your password?
            </Link>
          </p>
        </>
      }
    >
      {expired ? (
        <p role="status" className="rounded-md bg-warning-tint p-3 text-warning">
          Your session ended, so we signed you out. Please sign in again to carry on.
        </p>
      ) : null}
      <SampleModeNote kind="sign-in" />
      <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-5" noValidate>
        <FormField id="email" label="Email" error={errors.email?.message}>
          {(control) => (
            <Input {...control} type="email" autoComplete="email" {...form.register("email")} />
          )}
        </FormField>
        <PasswordField
          id="password"
          label="Password"
          autoComplete="current-password"
          error={errors.password?.message}
          registration={form.register("password")}
        />
        {problem ? (
          <p role="alert" className="font-semibold text-destructive">
            {problem.message}{" "}
            {problem.unverifiedEmail ? (
              <Link
                className="text-primary underline"
                href={authLink("/verify-email", { email: problem.unverifiedEmail, next })}
              >
                Enter your code
              </Link>
            ) : null}
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      <GoogleButton />
    </AuthCard>
  );
}
