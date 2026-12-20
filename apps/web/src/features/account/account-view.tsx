"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Download, Gauge, LogOut, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ErrorState } from "@/components/error-state";
import { FormField } from "@/components/form-field";
import { ListSkeleton } from "@/components/loading-state";
import { notify } from "@/components/notify";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { useSignOut } from "@/features/auth";
import { getAuthAdapter } from "@/lib/auth/adapter";
import { useSession } from "@/lib/auth/session-store";
import { formatBytes } from "@/lib/format";
import { useExportData, useProfile, useUpdateName } from "./account-queries";
import { DeleteAccountDialog } from "./delete-account-dialog";

const nameSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Tell us what to call you.")
    .max(80, "Please keep it under 80 letters."),
});

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3 rounded-lg border-2 border-border p-5"
    >
      <h2 className="font-heading text-xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Usage({
  label,
  used,
  limit,
  text,
}: {
  label: string;
  used: number;
  limit: number;
  text: string;
}) {
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="grid gap-1">
      <p className="font-semibold">
        {label}: <span className="font-normal">{text}</span>
      </p>
      <Progress value={percent} aria-label={label} className="max-w-md" />
    </div>
  );
}

function NameForm({ initial }: { initial: string }) {
  const update = useUpdateName();
  const form = useForm<z.infer<typeof nameSchema>>({
    resolver: zodResolver(nameSchema),
    defaultValues: { displayName: initial },
  });
  const { errors } = form.formState;
  return (
    <form
      noValidate
      className="grid max-w-md gap-3"
      onSubmit={form.handleSubmit((values) =>
        update.mutate(values.displayName, {
          onSuccess: () => notify.success("Name saved"),
          onError: (error) => notify.error(error),
        }),
      )}
    >
      <FormField id="displayName" label="Your name" error={errors.displayName?.message}>
        {(control) => <Input {...control} autoComplete="name" {...form.register("displayName")} />}
      </FormField>
      <div>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save name"}
        </Button>
      </div>
    </form>
  );
}

export function AccountView() {
  const profile = useProfile();
  const exportData = useExportData();
  const signOut = useSignOut();
  const [deleting, setDeleting] = useState(false);

  if (profile.isPending) return <ListSkeleton rows={3} label="Loading your account" />;
  if (profile.isError) {
    return (
      <ErrorState
        title="Couldn't load your account"
        error={profile.error}
        onRetry={() => void profile.refetch()}
      />
    );
  }
  const me = profile.data;

  function download() {
    exportData.mutate(undefined, {
      onSuccess: (data) => {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "knowledge-bank-export.json";
        link.click();
        URL.revokeObjectURL(url);
        notify.success("Your data was downloaded");
      },
      onError: (error) => notify.error(error),
    });
  }

  async function afterDeleted() {
    await getAuthAdapter().signOut();
    useSession.getState().deleted();
    notify.success("Your account was deleted");
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Your account" description={me.email} />

      <Section title="About you">
        <NameForm key={me.display_name ?? ""} initial={me.display_name ?? ""} />
      </Section>

      <Section title="What you have used">
        <Usage
          label="Storage"
          used={me.storage_used_bytes}
          limit={me.storage_limit_bytes}
          text={`${formatBytes(me.storage_used_bytes)} of ${formatBytes(me.storage_limit_bytes)}`}
        />
        <Usage
          label="Questions today"
          used={me.questions_today}
          limit={me.questions_daily_limit}
          text={`${me.questions_today} of ${me.questions_daily_limit}`}
        />
        <p className="text-muted-foreground">
          Each book can be up to {formatBytes(me.max_file_size_bytes)}. Your question count starts
          again tomorrow.
        </p>
        <div>
          <Button asChild variant="outline">
            <Link href="/ai-usage">
              <Gauge aria-hidden="true" /> See AI usage
            </Link>
          </Button>
        </div>
      </Section>

      <Section title="Your data">
        <p>
          Your questions, and the parts of your books needed to answer them, are sent to an AI
          service (Google Gemini) to write each answer.
        </p>
        <div>
          <Button variant="outline" disabled={exportData.isPending} onClick={download}>
            <Download aria-hidden="true" />
            {exportData.isPending ? "Preparing…" : "Download my data"}
          </Button>
        </div>
      </Section>

      <Section title="Sign out and delete">
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" onClick={() => void signOut()}>
            <LogOut aria-hidden="true" /> Sign out
          </Button>
          <Button variant="destructive" onClick={() => setDeleting(true)}>
            <Trash2 aria-hidden="true" /> Delete my account
          </Button>
        </div>
      </Section>

      <DeleteAccountDialog
        open={deleting}
        onOpenChange={setDeleting}
        onDeleted={() => void afterDeleted()}
      />
    </div>
  );
}
