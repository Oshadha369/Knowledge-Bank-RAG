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
import { GoogleButton } from "./google-button";
import { PasswordField } from "./password-field";
import { MIN_PASSWORD_LENGTH, signUpSchema } from "./schemas";

type Values = z.infer<typeof signUpSchema>;

export function SignUpForm() {
  const router = useRouter();
  const next = useSearchParams().get("next");
  const form = useForm<Values>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { displayName: "", email: "", password: "" },
  });
  const { errors, isSubmitting } = form.formState;

  async function onSubmit(values: Values) {
    try {
      await getAuthAdapter().signUp(values);
      router.push(authLink("/verify-email", { email: values.email.trim(), next }));
    } catch (error) {
      if (error instanceof AuthError && error.code === "email_taken") {
        form.setError("email", { message: friendlyMessage(error) });
      } else {
        notify.error(error);
      }
    }
  }

  return (
    <AuthCard
      title="Create your account"
      description="Start your own library. It takes a minute."
      footer={
        <p>
          Already have an account?{" "}
          <Link
            className="font-semibold text-primary underline"
            href={authLink("/sign-in", { next })}
          >
            Sign in
          </Link>
        </p>
      }
    >
      <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-5" noValidate>
        <FormField
          id="displayName"
          label="What should we call you?"
          error={errors.displayName?.message}
        >
          {(control) => (
            <Input {...control} autoComplete="name" {...form.register("displayName")} />
          )}
        </FormField>
        <FormField id="email" label="Email" error={errors.email?.message}>
          {(control) => (
            <Input {...control} type="email" autoComplete="email" {...form.register("email")} />
          )}
        </FormField>
        <PasswordField
          id="password"
          label="Password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
          error={errors.password?.message}
          registration={form.register("password")}
        />
        <p className="text-muted-foreground">
          To answer your questions, the questions you ask and the parts of your books needed to
          answer them are sent to an AI service (Google Gemini). By creating an account you agree to
          this.
        </p>
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? "Creating your account…" : "Create account"}
        </Button>
      </form>
      <GoogleButton />
    </AuthCard>
  );
}
