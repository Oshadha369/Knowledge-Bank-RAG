import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setAuthAdapter } from "@/lib/auth/adapter";
import { useSession } from "@/lib/auth/session-store";
import { controls } from "@/mocks/controls";
import { createMemoryAccountStorage, setAccountStorage } from "@/mocks/auth/accounts";
import { createMockAuthAdapter } from "@/mocks/auth/mock-adapter";
import type { ModelStatusScenario } from "@/mocks/model-status";
import { setupMockApi } from "@/mocks/test-utils";
import { failNext } from "@/mocks/controls";
import * as history from "@/lib/in-app-history";
import { ModelUsageView } from ".";

const router = { push: vi.fn(), back: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/ai-usage",
}));

setupMockApi();

beforeEach(async () => {
  router.push.mockClear();
  router.back.mockClear();
  localStorage.clear();
  setAccountStorage(createMemoryAccountStorage());
  const adapter = createMockAuthAdapter();
  setAuthAdapter(adapter);
  useSession
    .getState()
    .setSession(await adapter.signIn({ email: "reader@example.com", password: "reading-room-1" }));
});

function show(scenario: ModelStatusScenario = "healthy") {
  controls.modelStatus = scenario;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ModelUsageView />
    </QueryClientProvider>,
  );
}

const embeddings = () => screen.findByRole("region", { name: /Reading and searching/ });

describe("AI usage page", () => {
  it("shows a loading state first", () => {
    show();
    expect(screen.getByRole("status", { name: "Loading AI usage" })).toBeInTheDocument();
  });

  it("names both models and says plainly that all is well", async () => {
    show("healthy");
    const card = await embeddings();
    expect(within(card).getByText("gemini-embedding-2")).toBeInTheDocument();
    expect(await screen.findByText("The AI is working normally")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /Writing answers/ })).toBeInTheDocument();
  });

  it("writes the number and a label, not only a colour, for a healthy allowance", async () => {
    show("healthy"); // 180 of 1000 used: 82 % left
    const card = await embeddings();
    expect(within(card).getByRole("meter", { name: /82% left/ })).toHaveAttribute(
      "aria-valuenow",
      "82",
    );
    expect(within(card).getByText("Healthy availability")).toBeInTheDocument();
    expect(within(card).getByText(/180 requests, counted by Knowledge Bank/)).toBeInTheDocument();
    expect(within(card).getByText(/1,000 requests, as reported by Google/)).toBeInTheDocument();
  });

  it("shows moderate availability from 45% to 65%", async () => {
    show("moderate"); // 55 % left
    const card = await embeddings();
    expect(within(card).getByText("Moderate availability")).toBeInTheDocument();
    expect(within(card).getByRole("meter", { name: /55% left/ })).toBeInTheDocument();
  });

  it("shows low availability below 45%", async () => {
    show("low"); // 30 % left
    const card = await embeddings();
    expect(within(card).getByText("Low availability")).toBeInTheDocument();
    expect(await screen.findByText("The AI is close to its limit")).toBeInTheDocument();
  });

  it("is louder when almost nothing is left", async () => {
    show("critical"); // 4 % left
    const card = await embeddings();
    expect(within(card).getByText("Almost out")).toBeInTheDocument();
    expect(within(card).getByRole("meter", { name: /4% left/ })).toBeInTheDocument();
  });

  it("says a brief slow-down is brief, with its own countdown", async () => {
    show("busy");
    const card = await embeddings();
    expect(within(card).getByText("Briefly busy")).toBeInTheDocument();
    expect(within(card).getByText(/in \d+ seconds?/)).toBeInTheDocument();
    expect(within(card).getByText(/Reported by Google/)).toBeInTheDocument();
  });

  it("explains a used-up day: zero left, when it resets, and where the time comes from", async () => {
    show("daily-limit");
    const card = await embeddings();
    expect(within(card).getByText("Daily limit reached")).toBeInTheDocument();
    expect(within(card).getByRole("meter", { name: /0% left/ })).toBeInTheDocument();
    expect(within(card).getByText(/in 5 hours \d+ minutes/)).toBeInTheDocument();
    expect(within(card).getByText(/Reported by Google/)).toBeInTheDocument();
    expect(within(card).getByText(/Shown in your time zone/)).toBeInTheDocument();
    expect(
      await screen.findByText("The AI is paused until its allowance resets"),
    ).toBeInTheDocument();
  });

  it("shows what it does not know as not available, with no colour and no invented number", async () => {
    show("unknown");
    const card = await embeddings();
    expect(within(card).getByText("No information yet")).toBeInTheDocument();
    expect(within(card).getByRole("img", { name: /not measured/ })).toBeInTheDocument();
    expect(within(card).queryByRole("meter")).toBeNull();
    expect(within(card).getAllByText(/Not available/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/The AI is working normally/)).toBeNull();
  });

  it("shows a practice model as such", async () => {
    show("practice");
    const card = await screen.findByRole("region", { name: /Reading and searching/ });
    expect(within(card).getByText("Practice model")).toBeInTheDocument();
    expect(within(card).queryByRole("meter")).toBeNull();
  });

  it("shows the person's own daily questions from the app's own count", async () => {
    show("healthy");
    const card = await screen.findByRole("region", { name: "Your questions today" });
    expect(within(card).getByText(/questions left/)).toBeInTheDocument();
    expect(within(card).getByRole("meter")).toBeInTheDocument();
  });

  it("explains a failure and offers another try", async () => {
    failNext({ status: 500, code: "internal_error", path: "/model-status" });
    show("healthy");
    expect(await screen.findByText("Couldn't load the AI usage")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("The AI is working normally")).toBeInTheDocument();
  });

  it("goes back like the browser does, or to the library when there is nothing to go back to", async () => {
    const user = userEvent.setup();
    show("healthy");
    await embeddings();
    vi.spyOn(history, "canGoBackInApp").mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(router.back).toHaveBeenCalledTimes(1);
    vi.spyOn(history, "canGoBackInApp").mockReturnValue(false);
    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(router.push).toHaveBeenCalledWith("/library");
  });
});
