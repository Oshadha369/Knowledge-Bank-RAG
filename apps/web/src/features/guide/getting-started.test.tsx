import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatUi } from "@/features/chat";
import { useSession } from "@/lib/auth/session-store";
import { resetDb } from "@/mocks/db/store";
import { setupMockApi } from "@/mocks/test-utils";
import { GettingStarted } from "./getting-started";
import { useGuide } from "./guide-store";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

setupMockApi();

const USER = "user-1";

beforeEach(() => {
  useGuide.setState({ hiddenFor: [] });
  useChatUi.setState({ open: false });
  useSession.setState({
    status: "signed-in",
    session: {
      userId: USER,
      email: "new@example.com",
      displayName: "New",
      token: "t",
    },
  });
});

function renderGuide() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <main id="main" tabIndex={-1}>
        <GettingStarted />
      </main>
    </QueryClientProvider>,
  );
}

const guide = () => screen.queryByRole("region", { name: "Getting started" });

describe("GettingStarted", () => {
  it("walks someone with an empty library through three steps", async () => {
    await resetDb({ empty: true });
    renderGuide();
    await screen.findByRole("region", { name: "Getting started" });
    const steps = screen.getAllByRole("heading", { level: 3 }).map((step) => step.textContent);
    expect(steps).toEqual(["Make a shelf", "Add a book", "Ask a question"]);
  });

  it("stays away from someone who has already done all three, for good", async () => {
    renderGuide();
    await waitFor(() => expect(useGuide.getState().hiddenFor).toContain(USER));
    expect(guide()).not.toBeInTheDocument();
  });

  it("can be hidden, stays hidden, and leaves the keyboard somewhere", async () => {
    await resetDb({ empty: true });
    const user = userEvent.setup();
    const first = renderGuide();
    await user.click(await screen.findByRole("button", { name: "Hide this guide" }));
    expect(guide()).not.toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveFocus();

    first.unmount();
    renderGuide();
    expect(guide()).not.toBeInTheDocument();
  });

  it("is hidden per person, not for everyone on the device", async () => {
    await resetDb({ empty: true });
    useGuide.setState({ hiddenFor: ["someone-else"] });
    renderGuide();
    expect(await screen.findByRole("region", { name: "Getting started" })).toBeInTheDocument();
  });
});
