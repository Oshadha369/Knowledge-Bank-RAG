import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { useSession } from "@/lib/auth/session-store";
import { usePageRequests } from "@/lib/page-requests";
import { controls, failNext } from "@/mocks/controls";
import { SEED } from "@/mocks/db/seed";
import { getDb } from "@/mocks/db/store";
import { activeStreams } from "@/mocks/stream";
import { setupMockApi } from "@/mocks/test-utils";
import { ask, resetChat, stop, useAnswer } from "./answer-store";
import { ChatPanel } from "./chat-panel";
import { useChatUi } from "./chat-store";
import { plainText } from "./plain-text";
import { useComposer } from "./composer-store";

const push = vi.fn();
let pathname = "/library";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => pathname,
}));

setupMockApi();

beforeEach(() => {
  resetChat();
  push.mockClear();
  pathname = "/library";
});

function renderPanel(props: { overPage?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ChatPanel {...props} />
      <Toaster />
    </QueryClientProvider>,
  );
}

const here = () => useAnswer.getState().selected ?? "";
/** The answer in progress in the open conversation, if any. */
const liveHere = () => useAnswer.getState().lives[here()] ?? null;
const draftHere = () => useComposer.getState().drafts[here()] ?? { draft: "", mentions: [] };
const field = () => screen.getByRole("textbox", { name: "Your question" });
const log = () => screen.getByRole("log", { name: "Conversation" });
const answers = () => within(log()).queryAllByRole("article", { name: "Answer" });
const lastAnswer = () => answers().at(-1) as HTMLElement;

/** Waits for the seeded conversation, so that sending adds to it. */
async function open() {
  const user = userEvent.setup();
  renderPanel();
  await waitFor(() => expect(answers().length).toBeGreaterThan(0));
  return { user, before: answers().length };
}

async function send(user: ReturnType<typeof userEvent.setup>, question: string) {
  // "[[" is how user-event types one "[".
  await user.type(field(), question.replaceAll("[", "[["));
  await user.keyboard("{Enter}");
}

/** The buttons under an answer appear when it is finished. */
const finished = (count: number) =>
  waitFor(() => {
    expect(answers()).toHaveLength(count);
    expect(within(lastAnswer()).getByRole("button", { name: "Write again" })).toBeVisible();
  });

async function mention(user: ReturnType<typeof userEvent.setup>, typed: string, name: string) {
  await user.type(field(), `@${typed}`);
  // Highlighted means the search for what was typed is back: only then does Enter choose.
  await screen.findByRole("option", { name, selected: true });
  await user.keyboard("{Enter}");
}

describe("asking", () => {
  it("answers about two books chosen by keyboard and cites only those two", async () => {
    const { user, before } = await open();
    await mention(user, "Cell Biology No", "Cell Biology Notes");
    await mention(user, "Micro", "Microeconomics Summary");
    expect(field()).toHaveValue("");
    await send(user, "Give me an overview");
    await finished(before + 1);

    const sources = within(lastAnswer()).getByRole("list", { name: "Sources" });
    const labels = within(sources)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(labels).toHaveLength(2);
    expect(labels.join()).toContain("Cell Biology Notes, page");
    expect(labels.join()).toContain("Microeconomics Summary, page");
    expect(field()).toHaveValue("");
  });

  it("moves through the list of books with the arrow keys and closes it with Escape", async () => {
    const { user } = await open();
    await user.type(field(), "@Cell");
    await screen.findByRole("option", { selected: true });
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(1);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(field()).toHaveAttribute("aria-activedescendant", options[1]?.id);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(field()).toHaveValue("@Cell");
  });

  it("gives the question back when the day's questions are used up", async () => {
    const { user, before } = await open();
    await send(user, "One more [[quota]]");
    expect(await within(log()).findByRole("alert")).toHaveTextContent("limit for questions");
    expect(field()).toHaveValue("One more [[quota]]");
    expect(answers()).toHaveLength(before);
  });

  it("searches only the open shelf when asked to", async () => {
    pathname = `/shelves/${SEED.shelves.economics}`;
    const { user, before } = await open();
    await user.click(screen.getByRole("checkbox", { name: "Search this shelf only" }));
    await send(user, "Give me an overview");
    await finished(before + 1);
    expect(lastAnswer()).toHaveTextContent("Microeconomics Summary");
    expect(lastAnswer()).not.toHaveTextContent("Cell Biology");
  });
});

describe("while an answer is written", () => {
  it("stops, keeping the words that arrived", async () => {
    const { user, before } = await open();
    controls.tokenDelayMs = 30;
    await send(user, "Give me an overview");
    await waitFor(() => expect(liveHere()?.text).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Stop" }));
    await finished(before + 1);
    expect(lastAnswer()).toHaveTextContent("Here");
    expect(lastAnswer()).toHaveTextContent("cut short");
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it.each([
    ["fails", "[[error]]", "taking a break"],
    ["meets the daily AI limit", "[[limit]]", "allowance for today is used up"],
    ["loses the connection", "[[disconnect]]", "connection dropped"],
  ])("keeps the partial answer when it %s, and can try again", async (_n, marker, message) => {
    const { user, before } = await open();
    await send(user, `Give me an overview ${marker}`);
    expect(await within(log()).findByRole("alert")).toHaveTextContent(message);
    expect(answers()).toHaveLength(before + 1);
    const partial = lastAnswer().textContent;
    expect(partial).toContain("Here");

    await user.click(within(log()).getByRole("button", { name: "Try again" }));
    // The marker makes it fail again, which shows that a new answer was asked for.
    await waitFor(() => expect(within(log()).getByRole("alert")).toHaveTextContent(message));
    expect(answers()).toHaveLength(before + 1);
  });

  it("forgets everything when the person signs out", async () => {
    useSession.getState().setSession({
      userId: "a",
      email: "a@example.com",
      displayName: null,
      token: "t",
    });
    const { user } = await open();
    controls.tokenDelayMs = 30;
    await send(user, "Give me an overview");
    useComposer.getState().setDraft(here(), "secret");
    useSession.getState().leave();
    expect(liveHere()).toBeNull();
    expect(useComposer.getState().drafts).toEqual({});
    // The mock is still writing; let it end before the next test starts with fresh data.
    await waitFor(() => expect(activeStreams.size).toBe(0), { timeout: 5000 });
  });
});

describe("after an answer", () => {
  it("writes the last answer again in place of the old one", async () => {
    const { user, before } = await open();
    await send(user, "Give me an overview");
    await finished(before + 1);
    const first = lastAnswer().textContent;
    await user.click(within(lastAnswer()).getByRole("button", { name: "Write again" }));
    await waitFor(() => expect(lastAnswer().textContent).not.toBe(first));
    await finished(before + 1);
  });

  it("copies the answer without formatting marks", async () => {
    const { user } = await open();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    await user.click(within(lastAnswer()).getByRole("button", { name: "Copy" }));
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0]?.[0]).not.toContain("**");
  });

  it("opens a source at its page, again if chosen twice, and uncovers the page", async () => {
    const user = userEvent.setup();
    useChatUi.getState().setOpen(true);
    renderPanel({ overPage: true });
    await waitFor(() => expect(answers().length).toBeGreaterThan(0));
    const source = within(within(lastAnswer()).getByRole("list", { name: "Sources" })).getAllByRole(
      "button",
    )[0] as HTMLElement;
    await user.click(source);
    const address = push.mock.calls[0]?.[0] as string;
    expect(address).toMatch(/^\/documents\/[0-9a-f-]+\?page=\d+$/);
    expect(useChatUi.getState().open).toBe(false);

    const count = usePageRequests.getState().count;
    window.history.replaceState(null, "", address);
    await user.click(source);
    expect(push).toHaveBeenCalledOnce();
    expect(usePageRequests.getState().count).toBe(count + 1);
    window.history.replaceState(null, "", "/");
  });

  it("shows a deleted book without a link, and never links or loads anything in an answer", async () => {
    const db = await getDb();
    const answer = db.messages.filter((message) => message.role === "assistant").at(-1);
    expect(answer).toBeDefined();
    for (const message of db.messages.filter((m) => m.role === "assistant")) {
      message.content =
        "[a link](https://evil.example) ![tracker](https://evil.example/x.png) <img src=x>";
      message.citations = [
        {
          index: 1,
          document_id: SEED.documents.cellBiology,
          document_name: "Gone Book",
          document_available: false,
          page: 2,
          quote: null,
        },
      ];
    }
    await open();
    expect(lastAnswer()).toHaveTextContent("Gone Book: book deleted");
    expect(within(lastAnswer()).queryByRole("link")).not.toBeInTheDocument();
    expect(lastAnswer().querySelector("img, a")).toBeNull();
    expect(within(lastAnswer()).getAllByRole("button")).toHaveLength(2);
  });
});

describe("problems found in review", () => {
  const saved = async (content: string) =>
    (await getDb()).messages.filter((message) => message.content === content);

  it("stops an answer that has not started yet without asking the question twice", async () => {
    const { user, before } = await open();
    controls.latencyMs = [150, 150];
    await send(user, "Give me an overview");
    await user.click(screen.getByRole("button", { name: "Stop" }));
    await finished(before + 1);
    expect(field()).toHaveValue("");
    expect(await saved("Give me an overview")).toHaveLength(1);
  });

  it("keeps a stopped question on screen when the stop request fails", async () => {
    const { user, before } = await open();
    controls.tokenDelayMs = 30;
    await send(user, "Give me an overview");
    await waitFor(() => expect(liveHere()?.text).toBeTruthy());
    failNext({ status: 500, code: "internal_error", path: "/stop" });
    await user.click(screen.getByRole("button", { name: "Stop" }));
    // The saved copy takes over, so nothing is lost when the next question is asked.
    await waitFor(() => expect(liveHere()).toBeNull(), { timeout: 4000 });
    expect(answers()).toHaveLength(before + 1);
    expect(log()).toHaveTextContent("Give me an overview");
  });

  it("lets the saved answer take over when it finished with the panel closed", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const panel = (shown: boolean) => (
      <QueryClientProvider client={client}>{shown ? <ChatPanel /> : null}</QueryClientProvider>
    );
    const view = render(panel(true));
    await waitFor(() => expect(answers().length).toBeGreaterThan(0));
    controls.tokenDelayMs = 5;
    await send(user, "Give me an overview");
    await waitFor(() => expect(liveHere()?.messageId).toBeTruthy());
    view.rerender(panel(false));
    await waitFor(() => expect(liveHere()).toBeNull(), { timeout: 4000 });
  });

  it("opens the list of books again after it was closed and the question sent", async () => {
    const { user, before } = await open();
    await user.type(field(), "@");
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}{Enter}");
    await finished(before + 1);
    await user.type(field(), "@");
    expect(await screen.findByRole("listbox")).toBeVisible();
  });

  it("highlights no book while the list is still from an earlier search", async () => {
    const { user } = await open();
    await user.type(field(), "@");
    await screen.findByRole("option", { selected: true });
    controls.latencyMs = [300, 300];
    await user.type(field(), "Micro");
    // The earlier books are still listed, but Enter would not choose one of them.
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
    expect(screen.queryByRole("option", { selected: true })).not.toBeInTheDocument();
    expect(field()).not.toHaveAttribute("aria-activedescendant");
    expect(
      await screen.findByRole("option", { name: "Microeconomics Summary", selected: true }),
    ).toBeInTheDocument();
  });

  it("leaves the caret alone once the person is typing again", async () => {
    const { user } = await open();
    // Held frames stand in for a slow device, where one can arrive after the next key.
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    const typeAcrossFrame = async (first: string, rest: string) => {
      await user.keyboard(first);
      frames.splice(0).forEach((frame) => frame(0));
      await user.keyboard(rest);
    };

    await mention(user, "Cell Biology No", "Cell Biology Notes");
    await typeAcrossFrame("@M", "icro");
    expect(field()).toHaveValue("@Micro");

    await user.clear(field());
    await user.click(screen.getByRole("button", { name: "Choose a book" }));
    await typeAcrossFrame("M", "icro");
    expect(field()).toHaveValue("@Micro");
    vi.unstubAllGlobals();
  });

  it("never chooses a book from an earlier search", async () => {
    const { user } = await open();
    await user.type(field(), "@");
    await screen.findAllByRole("option");
    controls.latencyMs = [300, 300];
    await user.type(field(), "zzz");
    await user.keyboard("{Enter}");
    expect(field()).toHaveValue("@zzz");
    expect(draftHere().mentions).toEqual([]);
  });

  it("says so when the books cannot be looked up", async () => {
    const { user } = await open();
    failNext({ status: 500, code: "internal_error", path: "/search" });
    await user.type(field(), "@");
    expect(await screen.findByText("Your books couldn't be looked up.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findAllByRole("option")).not.toHaveLength(0);
  });

  it("drops a chosen book that no longer exists, and keeps the others", async () => {
    const { user } = await open();
    await mention(user, "Micro", "Microeconomics Summary");
    act(() =>
      useComposer
        .getState()
        .addMention(here(), { id: "00000000-0000-4000-8000-00000000dead", name: "Deleted Book" }),
    );
    const chosen = screen.getByRole("list", { name: "Books this question is about" });
    await waitFor(() => expect(chosen).not.toHaveTextContent("Deleted Book"));
    expect(chosen).toHaveTextContent("Microeconomics Summary");
  });

  it("keeps what was typed while the conversations were still loading", async () => {
    controls.latencyMs = [200, 200];
    const user = userEvent.setup();
    renderPanel();
    await user.type(field(), "Why is the");
    // The most recent conversation has now been chosen.
    await screen.findByText("How is the market price decided?");
    expect(field()).toHaveValue("Why is the");
    await user.type(field(), " sky blue?");
    expect(field()).toHaveValue("Why is the sky blue?");
  });

  it("does not offer to send before the conversation has loaded", async () => {
    failNext({ status: 500, code: "internal_error", path: "/chats" });
    const user = userEvent.setup();
    renderPanel();
    await screen.findByRole("alert");
    await user.type(field(), "Hello");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("keeps the keyboard's place after writing again and after stopping", async () => {
    const { user, before } = await open();
    controls.tokenDelayMs = 30;
    await user.click(within(lastAnswer()).getByRole("button", { name: "Write again" }));
    expect(log()).toHaveFocus();
    await user.click(await screen.findByRole("button", { name: "Stop" }));
    expect(field()).toHaveFocus();
    await finished(before);
  });

  it("removes only bold marks from a copied answer, never characters of the text", () => {
    expect(plainText("**Cells** (page 1): `2**10`, 2**10 and 3**2, **kwargs")).toBe(
      "Cells (page 1): `2**10`, 2**10 and 3**2, **kwargs",
    );
  });
});

describe("after the person has changed", () => {
  const signIn = (userId: string) =>
    useSession
      .getState()
      .setSession({ userId, email: `${userId}@example.com`, displayName: null, token: userId });
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("does not keep a conversation that was still being made for the person before", async () => {
    signIn("a");
    (await getDb()).chats = [];
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={client}>
        <ChatPanel />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByRole("textbox")).toBeVisible());
    await waitFor(() => expect(useAnswer.getState().selected).toMatch(/^new:/));
    controls.latencyMs = [200, 200];
    await send(user, "My first question");
    useSession.getState().leave();
    // The app takes the signed-in screens down and empties the cache, as here.
    view.unmount();
    client.clear();
    await pause(600);
    expect(client.getQueryCache().findAll({ queryKey: ["chats"] })).toEqual([]);
  });

  it("does not let a late stop request end the next person's answer", async () => {
    signIn("a");
    const { user } = await open();
    controls.tokenDelayMs = 30;
    await send(user, "Give me an overview");
    await waitFor(() => expect(liveHere()?.text).toBeTruthy());
    controls.latencyMs = [200, 200];
    failNext({ status: 500, code: "internal_error", path: "/stop" });
    void stop(SEED.chats.economics);
    signIn("b");
    controls.latencyMs = [0, 0];
    await ask(new QueryClient(), {
      key: SEED.chats.economics,
      content: "A new question",
      mentions: [],
      shelfId: null,
    });
    const last = (await getDb()).messages.at(-1);
    expect(last).toMatchObject({ role: "assistant", incomplete: false });
    resetChat();
    await waitFor(() => expect(activeStreams.size).toBe(0), { timeout: 5000 });
  });
});
