import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { SignUpForm } from "./sign-up-form";

const replace = vi.fn();
const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace, refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams(address.query),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
const signUp = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/client", () => ({ signUp: { email: signUp } }));

beforeEach(() => {
    vi.clearAllMocks();
    address.query = "callbackUrl=/invitation/a-token";
});

async function signUpWith(password = "a-long-password", requireVerification = false) {
    renderWithIntl(<SignUpForm requireVerification={requireVerification} />);
    await userEvent.type(screen.getByLabelText("Name"), "Rosa");
    await userEvent.type(screen.getByLabelText("Email"), "rosa@example.com");
    await userEvent.click(screen.getByLabelText("Password"));
    await userEvent.paste(password);
    await userEvent.click(screen.getByLabelText("Confirm password"));
    await userEvent.paste(password);
    await userEvent.click(screen.getByRole("button", { name: "Sign up" }));
}

const signIn = "/sign-in?callbackUrl=%2Finvitation%2Fa-token";

it("says on the field that the e-mail has an account, and offers to sign in to it", async () => {
    signUp.mockResolvedValue({ error: { status: 422, code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" } });
    await signUpWith();

    const email = screen.getByLabelText("Email");
    await vi.waitFor(() => expect(email).toHaveAccessibleDescription("An account with this email already exists"));
    expect(email).toHaveFocus();
    expect(screen.getByRole("link", { name: "Sign in with that email" })).toHaveAttribute("href", signIn);

    // Another address may be tried: the offer was about the first
    await userEvent.type(email, "x");
    expect(screen.queryByRole("link", { name: "Sign in with that email" })).not.toBeInTheDocument();
});

it("says that a password is too long before sending it", async () => {
    await signUpWith("a".repeat(129));
    expect(await screen.findByText("Password must be at most 128 characters")).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
});

it("says how long to wait after too many accounts, above the button", async () => {
    signUp.mockResolvedValue({ error: { status: 429, retryAfter: 30 } });
    await signUpWith();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts. Try again in 30 seconds.");
});

it("goes on to the destination, and carries it to the sign-in page", async () => {
    signUp.mockResolvedValue({ error: null });
    await signUpWith();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/invitation/a-token"));
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", signIn);
});

it("keeps the destination in the page while the e-mail is confirmed, and out of what is sent", async () => {
    signUp.mockResolvedValue({ error: null });
    await signUpWith("a-long-password", true);
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith(signIn));
    expect(toast.success).toHaveBeenCalledWith("Account created! Check your inbox to confirm your e-mail.", expect.anything());
    expect(JSON.stringify(signUp.mock.calls)).not.toContain("a-token");
});

it("drops a destination on another site", async () => {
    address.query = "callbackUrl=//evil.example";
    signUp.mockResolvedValue({ error: null });
    await signUpWith();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
});

it("tells a password manager which field has the account", () => {
    renderWithIntl(<SignUpForm requireVerification={false} />);
    expect(screen.getByLabelText("Email")).toHaveAttribute("autocomplete", "username");
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "new-password");
});
