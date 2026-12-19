import { TriangleAlert } from "lucide-react";
import { friendlyMessage, isRetryable } from "@/lib/api/error-messages";
import { Button } from "@/components/ui/button";

/** Shows a failure in plain words. Pass the caught error; the message is chosen for the reader. */
export function ErrorState({
  error,
  title = "That didn't work",
  onRetry,
}: {
  error: unknown;
  title?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-lg border-2 border-destructive bg-destructive/5 p-5"
    >
      <div className="flex items-center gap-2 text-destructive">
        <TriangleAlert className="size-6" aria-hidden="true" />
        <h2 className="font-heading text-xl font-semibold">{title}</h2>
      </div>
      <p className="text-foreground">{friendlyMessage(error)}</p>
      {onRetry && isRetryable(error) ? (
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
