import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { setAuthAdapter } from "@/lib/auth/adapter";
import { SAMPLE_ACCOUNT, SAMPLE_MODE_CODE } from "@/lib/auth/sample-mode";
import { useSession } from "@/lib/auth/session-store";
import { createMockAuthAdapter } from "@/mocks/auth/mock-adapter";
import { createMemoryAccountStorage, setAccountStorage } from "@/mocks/auth/accounts";
import { useInstantControls } from "@/mocks/controls";
import { createMemoryPersistence } from "@/mocks/db/persistence";
import { setPersistence } from "@/mocks/db/store";
import {
  ForgotPasswordForm,
  GuestOnly,
  RequireAuth,
  ResetPasswordForm,
  SignInForm,
  SignUpForm,
  VerifyEmailForm,
} from ".";

const push = vi.fn();
const replace = vi.fn();
let search = "";
let pathname = "/shelves/abc";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
  search = "";
  pathname = "/shelves/abc";
  localStorage.clear();
  setAccountStorage(createMemoryAccountStorage());
  setPersistence(createMemoryPersistence());
  useInstantControls();
  setAuthAdapter(createMockAuthAdapter());
  useSession.setState({ status: "signed-out", session: null });
});

function renderWithApp(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      {ui}
      <Toaster />
    </QueryClientProvider>,
  );
}

describe("sign in", () => {
  it("asks for what is missing", async () => {
    const user = userEvent.setup();
    renderWithApp(<SignInForm />);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter your email.")).toBeInTheDocument();
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
  });

  it("explains a wrong password without saying which part was wrong, and keeps the email", async () => {
    const user = userEvent.setup();
    renderWithApp(<SignInForm />);
    await user.type(screen.getByLabelText("Email"), SAMPLE_ACCOUNT.email);
    await user.type(screen.getByLabelText("Password"), "not-the-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/email and password don't match/i);
    expect(screen.getByLabelText("Email")).toHaveValue(SAMPLE_ACCOUNT.email);
    expect(useSession.getState().status).toBe("signed-out");
  });

  it("signs in with the right password", async () => {
    const user = userEvent.setup();
    renderWithApp(<SignInForm />);
    await user.type(screen.getByLabelText("Email"), SAMPLE_ACCOUNT.email);
    await user.type(screen.getByLabelText("Password"), SAMPLE_ACCOUNT.password);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(useSession.getState().status).toBe("signed-in"));
    expect(useSession.getState().session?.email).toBe(SAMPLE_ACCOUNT.email);
  });

  it("can show and hide the password", async () => {
    const user = userEvent.setup();
    renderWithApp(<SignInForm />);
    const field = screen.getByLabelText("Password");
    expect(field).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: /Show password/ }));
    expect(field).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: /Hide password/ }));
    expect(field).toHaveAttribute("type", "password");
  });

  it("signs in with Google", async () => {
    const user = userEvent.setup();
    renderWithApp(<SignInForm />);
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    await waitFor(() => expect(useSession.getState().status).toBe("signed-in"));
  });

  it("tells people whose session ended, and keeps where they were going on its links", () => {
    search = "next=%2Fshelves%2Fabc&expired=1";
    renderWithApp(<SignInForm />);
    expect(screen.getByRole("status")).toHaveTextContent(/session ended/i);
    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute(
      "href",
      "/sign-up?next=%2Fshelves%2Fabc",
    );
  });
});

describe("sign up and confirm email", () => {
  async function fillSignUp(
    user: ReturnType<typeof userEvent.setup>,
    values: { name: string; email: string; password: string },
  ) {
    await user.type(screen.getByLabelText("What should we call you?"), values.name);
    await user.type(screen.getByLabelText("Email"), values.email);
    await user.type(screen.getByLabelText("Password"), values.password);
    await user.click(screen.getByRole("button", { name: "Create account" }));
  }

  it("states what is sent to the AI service before the account is made", () => {
    renderWithApp(<SignUpForm />);
    expect(screen.getByText(/sent to an AI service/i)).toBeInTheDocument();
  });

  it("rejects a short password", async () => {
    const user = userEvent.setup();
    renderWithApp(<SignUpForm />);
    await fillSignUp(user, { name: "Nia", email: "nia@example.com", password: "short" });
    expect(await screen.findByText("Use at least 8 characters.")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("explains a taken email beside the email field", async () => {
    const user = userEvent.setup();
    renderWithApp(<SignUpForm />);
    await fillSignUp(user, { name: "Nia", email: SAMPLE_ACCOUNT.email, password: "long-enough-1" });
    const message = await screen.findByText(/may already exist/i);
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription(message.textContent ?? "");
  });

  it("moves on to the code screen, and the code then signs the person in", async () => {
    const user = userEvent.setup();
    const signUp = renderWithApp(<SignUpForm />);
    await fillSignUp(user, { name: "Nia", email: "nia@example.com", password: "long-enough-1" });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/verify-email?email=nia%40example.com"));
    signUp.unmount();

    search = "email=nia%40example.com";
    renderWithApp(<VerifyEmailForm />);
    await user.type(screen.getByLabelText("Code from your email"), "000000");
    await user.click(screen.getByRole("button", { name: "Confirm email" }));
    expect(await screen.findByText(/code isn't right/i)).toBeInTheDocument();
    expect(useSession.getState().status).toBe("signed-out");

    await user.clear(screen.getByLabelText("Code from your email"));
    await user.type(screen.getByLabelText("Code from your email"), SAMPLE_MODE_CODE);
    await user.click(screen.getByRole("button", { name: "Confirm email" }));
    await waitFor(() => expect(useSession.getState().status).toBe("signed-in"));
  });

  it("sends people with an unconfirmed email to the code screen from sign-in", async () => {
    const user = userEvent.setup();
    await createMockAuthAdapter().signUp({
      email: "late@example.com",
      password: "long-enough-1",
      displayName: "Late",
    });
    renderWithApp(<SignInForm />);
    await user.type(screen.getByLabelText("Email"), "late@example.com");
    await user.type(screen.getByLabelText("Password"), "long-enough-1");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("link", { name: "Enter your code" })).toHaveAttribute(
      "href",
      "/verify-email?email=late%40example.com",
    );
  });
});

describe("forgotten password", () => {
  it("gives the same answer whether or not the email has an account", async () => {
    const user = userEvent.setup();
    renderWithApp(<ForgotPasswordForm />);
    await user.type(screen.getByLabelText("Email"), "nobody@example.com");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(
      await screen.findByText(/If there is an account for nobody@example.com/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "I have my code" })).toHaveAttribute(
      "href",
      "/reset-password?email=nobody%40example.com",
    );
  });

  it("changes the password with the code, then goes to sign-in", async () => {
    const user = userEvent.setup();
    search = `email=${encodeURIComponent(SAMPLE_ACCOUNT.email)}`;
    renderWithApp(<ResetPasswordForm />);
    await user.type(screen.getByLabelText("Code from your email"), "999999");
    await user.type(screen.getByLabelText("New password"), "another-long-one");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText(/code isn't right/i)).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Code from your email"));
    await user.type(screen.getByLabelText("Code from your email"), SAMPLE_MODE_CODE);
    await user.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/sign-in"));
  });
});

describe("guards", () => {
  it("sends a signed-out visitor to sign in and remembers where they were going", async () => {
    renderWithApp(
      <RequireAuth>
        <p>Secret shelf</p>
      </RequireAuth>,
    );
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/sign-in?next=%2Fshelves%2Fabc"));
    expect(screen.queryByText("Secret shelf")).not.toBeInTheDocument();
  });

  it("adds a notice when the server ended the session", async () => {
    useSession.setState({ status: "expired", session: null });
    renderWithApp(
      <RequireAuth>
        <p>Secret shelf</p>
      </RequireAuth>,
    );
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/sign-in?next=%2Fshelves%2Fabc&expired=1"),
    );
  });

  it("sends a person whose account was deleted to create a new one", async () => {
    useSession.setState({ status: "deleted", session: null });
    renderWithApp(
      <RequireAuth>
        <p>Secret shelf</p>
      </RequireAuth>,
    );
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/sign-up"));
  });

  it("does not remember the page after signing out on purpose", async () => {
    useSession.setState({ status: "left", session: null });
    renderWithApp(
      <RequireAuth>
        <p>Secret shelf</p>
      </RequireAuth>,
    );
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/sign-in"));
  });

  it("shows the page to a signed-in person", () => {
    useSession.setState({
      status: "signed-in",
      session: { userId: "u", email: "a@b.co", displayName: null, token: "t" },
    });
    renderWithApp(
      <RequireAuth>
        <p>Secret shelf</p>
      </RequireAuth>,
    );
    expect(screen.getByText("Secret shelf")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("sends a signed-in person away from sign-in to where they were going, but never off the site", async () => {
    useSession.setState({
      status: "signed-in",
      session: { userId: "u", email: "a@b.co", displayName: null, token: "t" },
    });
    search = "next=%2Fshelves%2Fabc";
    const first = renderWithApp(
      <GuestOnly>
        <p>Sign-in form</p>
      </GuestOnly>,
    );
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/shelves/abc"));
    first.unmount();
    replace.mockClear();

    search = "next=https%3A%2F%2Fevil.example";
    renderWithApp(
      <GuestOnly>
        <p>Sign-in form</p>
      </GuestOnly>,
    );
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/library"));
  });
});
