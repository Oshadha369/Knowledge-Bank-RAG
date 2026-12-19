import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { controls, failNext } from "@/mocks/controls";
import { SEED } from "@/mocks/db/seed";
import { getDb } from "@/mocks/db/store";
import { activeStreams } from "@/mocks/stream";
import { setupMockApi } from "@/mocks/test-utils";
import { resetChat, stop, useAnswer } from "./answer-store";
import { ChatPanel } from "./chat-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/library",
}));

setupMockApi();
beforeEach(() => resetChat());

const field = () => screen.getByRole("textbox", { name: "Your question" });
const log = () => screen.getByRole("log", { name: "Conversation" });
const answers = () => within(log()).queryAllByRole("article", { name: "Answer" });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
type User = ReturnType<typeof userEvent.setup>;

const ECONOMICS = "Economics revision";
const OSMOSIS = "Osmosis questions";

async function open() {
  const user = userEvent.setup();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ChatPanel />
      <Toaster />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(answers()).toHaveLength(1));
  return user;
}

async function send(user: User, question: string) {
  await user.type(field(), question);
  await user.keyboard("{Enter}");
}

async function showList(user: User) {
  await user.click(button("All chats"));
  await screen.findByRole("button", { name: `Options for ${OSMOSIS}` });
}

/** Opens a conversation from the list by its name. */
async function switchTo(user: User, title: string) {
  await showList(user);
  await user.click(button(new RegExp(`^${title}`)));
}

async function choose(user: User, title: string, item: "Rename" | "Delete") {
  await user.click(button(`Options for ${title}`));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

const liveMessageId = () => {
  const { lives, selected } = useAnswer.getState();
  return lives[selected ?? ""]?.messageId;
};

/** Lets a mock answer that is still being written end before the next test. */
const quiet = () => waitFor(() => expect(activeStreams.size).toBe(0), { timeout: 16_000 });

describe("several conversations", () => {
  it("opens the most recent one and switches to another with its own messages", async () => {
    const user = await open();
    expect(log()).toHaveTextContent("market price");
    await switchTo(user, OSMOSIS);
    await waitFor(() => expect(log()).toHaveTextContent("What is osmosis?"));
    expect(log()).not.toHaveTextContent("market price");
    expect(screen.getByTitle(OSMOSIS)).toBeInTheDocument();
  });

  it("starts a new one, named after its first question", async () => {
    const user = await open();
    await user.click(button("New chat"));
    expect(answers()).toHaveLength(0);
    expect(log()).toHaveTextContent("Ask a question");
    // Choosing it again makes nothing: the server hears of it with the first question.
    await user.click(button("New chat"));
    expect((await getDb()).chats).toHaveLength(2);

    await send(user, "What is active transport?");
    await waitFor(() => expect(answers()).toHaveLength(1));
    await waitFor(() => expect(screen.getByTitle("What is active transport?")).toBeInTheDocument());
    await showList(user);
    expect(button(/^What is active transport\?/)).toHaveAttribute("aria-current", "true");
    expect((await getDb()).chats).toHaveLength(3);
  });

  it("renames one, refusing an empty name", async () => {
    const user = await open();
    await showList(user);
    await choose(user, OSMOSIS, "Rename");
    const name = await screen.findByRole("textbox", { name: "Name" });
    expect(name).toHaveValue(OSMOSIS);
    await user.clear(name);
    await user.click(button("Save name"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Give the conversation a name.");
    await user.type(name, "Water and cells");
    await user.click(button("Save name"));
    expect(await screen.findByRole("button", { name: /^Water and cells/ })).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("deletes the open one only after asking, and opens another", async () => {
    const user = await open();
    await showList(user);
    await choose(user, ECONOMICS, "Delete");
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect((await getDb()).chats).toHaveLength(2);

    await choose(user, ECONOMICS, "Delete");
    await user.click(await screen.findByRole("button", { name: "Delete conversation" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: new RegExp(`^${ECONOMICS}`) })).toBeNull(),
    );
    const db = await getDb();
    expect(db.chats).toHaveLength(1);
    expect(db.messages.every((message) => message.chat_id === SEED.chats.osmosis)).toBe(true);
    expect(useAnswer.getState().selected).toBe(SEED.chats.osmosis);
  });

  it("keeps a conversation that could not be deleted", async () => {
    const user = await open();
    await showList(user);
    failNext({ status: 500, code: "internal_error", path: "/chats/" });
    await choose(user, OSMOSIS, "Delete");
    await user.click(await screen.findByRole("button", { name: "Delete conversation" }));
    expect(await screen.findByText(/Something went wrong/)).toBeVisible();
    expect(button(new RegExp(`^${OSMOSIS}`))).toBeInTheDocument();
  });

  it("shows an empty state when there are none", async () => {
    (await getDb()).chats = [];
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ChatPanel />
      </QueryClientProvider>,
    );
    await user.click(button("All chats"));
    expect(await screen.findByText("No conversations yet")).toBeVisible();
  });
});

describe("switching while an answer is written", () => {
  // Slow enough to still be writing after the list is opened, even on a busy machine.
  it(
    "never mixes them, says which is answering, and loses nothing",
    { timeout: 20_000 },
    async () => {
      const user = await open();
      controls.tokenDelayMs = 100;
      await send(user, "Give me an overview");
      await waitFor(() => expect(answers()).toHaveLength(2));

      await showList(user);
      expect(button(new RegExp(`^${ECONOMICS}.*Answering`))).toBeInTheDocument();
      await user.click(button(new RegExp(`^${OSMOSIS}`)));
      await waitFor(() => expect(log()).toHaveTextContent("What is osmosis?"));
      expect(log()).not.toHaveTextContent("Give me an overview");
      expect(button("Send")).toBeInTheDocument();

      await switchTo(user, ECONOMICS);
      expect(log()).toHaveTextContent("Give me an overview");
      await quiet();
      await waitFor(() => expect(answers()).toHaveLength(2));
      await waitFor(() => expect(useAnswer.getState().lives).toEqual({}));
    },
  );

  it("answers in two conversations at once, each in its own", async () => {
    const user = await open();
    controls.tokenDelayMs = 20;
    await send(user, "First question, an overview");
    await switchTo(user, OSMOSIS);
    await waitFor(() => expect(log()).toHaveTextContent("What is osmosis?"));
    await send(user, "Second question, an overview");
    await quiet();

    const db = await getDb();
    const inChat = (id: string) =>
      db.messages.filter((message) => message.chat_id === id).map((message) => message.content);
    expect(inChat(SEED.chats.economics)).toContain("First question, an overview");
    expect(inChat(SEED.chats.economics)).not.toContain("Second question, an overview");
    expect(inChat(SEED.chats.osmosis)).toContain("Second question, an overview");
    await waitFor(() => expect(answers()).toHaveLength(2));
    expect(log()).not.toHaveTextContent("First question");
  });

  it("keeps an answer that started in a new conversation after moving away", async () => {
    const user = await open();
    controls.tokenDelayMs = 20;
    await user.click(button("New chat"));
    await send(user, "A new overview");
    await switchTo(user, OSMOSIS);
    await quiet();
    await switchTo(user, "A new overview");
    await waitFor(() => expect(answers()).toHaveLength(1));
    expect(log()).toHaveTextContent("A new overview");
  });

  it("forgets an answer whose conversation is deleted", async () => {
    const user = await open();
    controls.tokenDelayMs = 20;
    await send(user, "Give me an overview");
    await showList(user);
    await choose(user, ECONOMICS, "Delete");
    await user.click(await screen.findByRole("button", { name: "Delete conversation" }));
    await waitFor(() => expect(useAnswer.getState().lives).toEqual({}));
    await quiet();
    expect((await getDb()).messages.every((m) => m.chat_id === SEED.chats.osmosis)).toBe(true);
  });

  it("keeps what is being typed with its own conversation", async () => {
    const user = await open();
    await user.type(field(), "half a question");
    await switchTo(user, OSMOSIS);
    expect(field()).toHaveValue("");
    await user.type(field(), "another one");
    await switchTo(user, ECONOMICS);
    expect(field()).toHaveValue("half a question");
  });
});

describe("history", () => {
  it("shows every message of a long conversation, past the first page", async () => {
    const db = await getDb();
    const [question, answer] = db.messages.filter((m) => m.chat_id === SEED.chats.economics);
    if (!question || !answer) throw new Error("no sample conversation");
    for (let n = 1; n <= 60; n += 1) {
      db.messages.push(
        { ...question, id: crypto.randomUUID(), content: `Question number ${n}` },
        { ...answer, id: crypto.randomUUID(), citations: [] },
      );
    }
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ChatPanel />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(answers()).toHaveLength(61), { timeout: 8000 });
    expect(log()).toHaveTextContent("Question number 60");
    expect(user).toBeDefined();
  });

  it("moves a question to a new conversation when the open one was deleted elsewhere", async () => {
    const user = await open();
    const db = await getDb();
    db.chats = db.chats.filter((chat) => chat.id !== SEED.chats.economics);
    await send(user, "Still there?");
    expect(await within(log()).findByRole("alert")).toHaveTextContent("couldn't find");
    expect(field()).toHaveValue("Still there?");
    expect(useAnswer.getState().selected).toMatch(/^new:/);
  });
});

describe("problems found in review", () => {
  const extraChats = async (count: number) => {
    const db = await getDb();
    const [sample] = db.chats;
    if (!sample) throw new Error("no sample conversation");
    for (let n = 1; n <= count; n += 1) {
      db.chats.push({
        ...sample,
        id: crypto.randomUUID(),
        title: `Old chat ${n}`,
        created_at: new Date(2000, 0, n).toISOString(),
        updated_at: new Date(2000, 0, n).toISOString(),
      });
    }
  };

  it("finds an unsent question again under New chat", async () => {
    const user = await open();
    await user.click(button("New chat"));
    await user.type(field(), "not sent yet");
    await switchTo(user, OSMOSIS);
    await user.click(button("New chat"));
    expect(field()).toHaveValue("not sent yet");
  });

  it("leaves the keyboard where it is when a new conversation gets its id", async () => {
    const user = await open();
    await user.click(button("New chat"));
    controls.latencyMs = [200, 200];
    await send(user, "A first question");
    button("All chats").focus();
    await waitFor(() => expect(useAnswer.getState().selected).not.toMatch(/^new:/), {
      timeout: 3000,
    });
    expect(button("All chats")).toHaveFocus();
    controls.latencyMs = [0, 0];
    await quiet();
  });

  it("does not send while the books are still being looked up", async () => {
    const user = await open();
    controls.latencyMs = [300, 300];
    await user.type(field(), "Summarise @Cell");
    await user.keyboard("{Enter}");
    expect(field()).toHaveValue("Summarise @Cell");
    expect(useAnswer.getState().lives).toEqual({});
  });

  it("does not leave an empty conversation when the first question is refused", async () => {
    const user = await open();
    await user.click(button("New chat"));
    await send(user, "Please [[[[quota]]");
    expect(await within(log()).findByRole("alert")).toHaveTextContent("limit for questions");
    expect(field()).toHaveValue("Please [[quota]]");
    expect((await getDb()).chats).toHaveLength(2);
    expect(useAnswer.getState().selected).toMatch(/^new:/);
  });

  it("shows nothing from a conversation deleted elsewhere in the one that replaces it", async () => {
    const user = await open();
    await send(user, "Fail [[[[error]]");
    await within(log()).findByRole("button", { name: "Try again" });
    const db = await getDb();
    db.chats = db.chats.filter((chat) => chat.id !== SEED.chats.economics);
    await user.click(within(log()).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(useAnswer.getState().selected).toMatch(/^new:/));
    expect(answers()).toHaveLength(0);
    expect(within(log()).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it.each([
    ["failed", "[[[[error]]", "An answer in another conversation didn't finish."],
    ["stopped", "", "An answer in another conversation was stopped."],
  ])(
    "says that an answer elsewhere %s",
    async (kind, marker, words) => {
      const user = await open();
      // A failure strikes on the fourth word: not before the other conversation is open.
      controls.tokenDelayMs = 1000;
      await send(user, `Give me an overview ${marker}`);
      await waitFor(() => expect(liveMessageId()).toBeTruthy());
      const asked = useAnswer.getState().selected ?? "";
      await switchTo(user, OSMOSIS);
      if (kind === "stopped") void stop(asked);
      await waitFor(() => expect(screen.getByText(words)).toBeInTheDocument(), { timeout: 8000 });
      await quiet();
    },
    20_000,
  );

  it("treats a conversation already deleted elsewhere as deleted", async () => {
    const user = await open();
    await showList(user);
    const db = await getDb();
    db.chats = db.chats.filter((chat) => chat.id !== SEED.chats.osmosis);
    await choose(user, OSMOSIS, "Delete");
    await user.click(await screen.findByRole("button", { name: "Delete conversation" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: new RegExp(`^${OSMOSIS}`) })).toBeNull(),
    );
  });

  it("says when more conversations could not be loaded, and tries again", async () => {
    await extraChats(35);
    const user = await open();
    await showList(user);
    failNext({ status: 500, code: "internal_error", path: "cursor=" });
    await user.click(button("Show more"));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't be loaded");
    await user.click(button("Try again"));
    expect(await screen.findByRole("button", { name: /^Old chat 1(?!\d)/ })).toBeInTheDocument();
  });

  it("names an open conversation that is past the first page", async () => {
    await extraChats(35);
    const oldest = (await getDb()).chats.find((chat) => chat.title === "Old chat 1");
    useAnswer.setState({ selected: oldest?.id ?? "" });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ChatPanel />
      </QueryClientProvider>,
    );
    expect(await screen.findByTitle("Old chat 1")).toBeInTheDocument();
  });
});
