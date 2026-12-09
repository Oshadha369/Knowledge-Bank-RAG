"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { FormField } from "@/components/form-field";
import { notify } from "@/components/notify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { friendlyMessage } from "@/lib/api/error-messages";
import { getAuthAdapter } from "@/lib/auth/adapter";
import { AuthError } from "@/lib/auth/errors";
import { useSession } from "@/lib/auth/session-store";
import { AuthCard } from "./auth-card";
import { authLink } from "./auth-links";
import { SampleModeNote } from "./sample-mode-note";
import { verifySchema } from "./schemas";

type Values = z.infer<typeof verifySchema>;

export function VerifyEmailForm() {
  const params = useSearchParams();
  const next = params.get("next");
  const form = useForm<Values>({
    resolver: zodResolver(verifySchema),
    defaultValues: { email: params.get("email") ?? "", code: "" },
  });
  const { errors, isSubmitting } = form.formState;

  async function onSubmit(values: Values) {
    try {
      useSession.getState().setSession(await getAuthAdapter().verifyEmail(values));
    } catch (error) {
      if (error instanceof AuthError && error.code === "invalid_code") {
        form.setError("code", { message: friendlyMessage(error) });
      } else {
        notify.error(error);
      }
    }
  }

  async function resend() {
    const email = form.getValues("email");
    if (!(await form.trigger("email"))) return;
    try {
      await getAuthAdapter().resendCode(email);
      notify.success("We sent a new code");
    } catch (error) {
      notify.error(error);
    }
  }

  return (
    <AuthCard
      title="Check your email"
      description="We sent a 6-number code to confirm your email address."
      footer={
        <p>
          Wrong address?{" "}
          <Link
            className="font-semibold text-primary underline"
            href={authLink("/sign-up", { next })}
          >
            Start again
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
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? "Checking…" : "Confirm email"}
        </Button>
        <Button type="button" variant="outline" onClick={() => void resend()}>
          Send a new code
        </Button>
      </form>
    </AuthCard>
  );
}
