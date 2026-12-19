import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BookOpen } from "lucide-react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { friendlyMessage, isRetryable } from "@/lib/api/error-messages";
import { ConfirmDialog } from "./confirm-dialog";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { ListSkeleton } from "./loading-state";
import { StatusBadge } from "./status-badge";
import { Button } from "./ui/button";

describe("friendlyMessage", () => {
  it("uses plain words for known failures", () => {
    expect(friendlyMessage(new ApiError(429, "quota_exceeded", "technical"))).toMatch(/limit/i);
    expect(friendlyMessage(new ApiError(409, "shelf_name_taken", "technical"))).toMatch(
      /already have a shelf/i,
    );
  });

  it("never leaks technical text or status codes for unknown failures", () => {
    const text = friendlyMessage(new ApiError(418, "teapot", "stack trace here"));
    expect(text).not.toMatch(/418|teapot|stack/i);
    expect(friendlyMessage(new Error("boom"))).not.toMatch(/boom/);
  });

  it("treats server and network failures as retryable, not-found as final", () => {
    expect(isRetryable(new ApiError(503, "provider_unavailable", "x"))).toBe(true);
    expect(isRetryable(new ApiError(0, "network_error", "x"))).toBe(true);
    expect(isRetryable(new ApiError(404, "document_not_found", "x"))).toBe(false);
  });
});

describe("ErrorState", () => {
  it("announces the problem and offers Try again when it can help", async () => {
    const onRetry = vi.fn();
    render(<ErrorState error={new ApiError(0, "network_error", "x")} onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn't reach the server/i);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("hides Try again when retrying cannot help", () => {
    render(<ErrorState error={new ApiError(404, "shelf_not_found", "x")} onRetry={() => {}} />);
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});

describe("EmptyState and ListSkeleton", () => {
  it("shows the message and its action", () => {
    render(
      <EmptyState
        icon={BookOpen}
        title="Nothing here"
        description="Add a book."
        action={<Button>Add</Button>}
      />,
    );
    expect(screen.getByRole("heading", { name: "Nothing here" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
  });

  it("announces loading once", () => {
    render(<ListSkeleton rows={4} label="Loading your books" />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status", { name: "Loading your books" })).toBeInTheDocument();
  });
});

describe("StatusBadge", () => {
  it("shows words for each status, not only colour", () => {
    render(
      <>
        <StatusBadge status="uploading" />
        <StatusBadge status="processing" />
        <StatusBadge status="ready" />
        <StatusBadge status="failed" />
      </>,
    );
    for (const text of ["Uploading", "Reading your book…", "Ready", "Couldn't read this book"]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
  });
});

describe("ConfirmDialog", () => {
  it("shows a destructive choice in the danger style only", async () => {
    render(
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title="Delete this shelf?"
        description="This can't be undone."
        confirmLabel="Delete shelf"
        destructive
        onConfirm={() => {}}
      />,
    );
    const confirm = await screen.findByRole("button", { name: "Delete shelf" });
    expect(confirm).toHaveClass("bg-destructive");
    expect(confirm).not.toHaveClass("bg-primary");
  });

  function Harness({ onConfirm }: { onConfirm: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Delete</Button>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="Delete this shelf?"
          description="This can't be undone."
          confirmLabel="Delete shelf"
          destructive
          onConfirm={onConfirm}
        />
      </>
    );
  }

  it("does nothing on Cancel and closes", async () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alertdialog", { name: "Delete this shelf?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("confirms with the keyboard and focuses Cancel first", async () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Delete shelf" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("closes on Escape", async () => {
    render(<Harness onConfirm={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
