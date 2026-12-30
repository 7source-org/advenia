import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { SignInForm } from "./sign-in-form";

const replace = vi.fn();
const push = vi.fn();
const address = vi.hoisted(() => ({ query: "" }));
const router = { replace, push, refresh: vi.fn() };
vi.mock("next/navigation", () => ({
    useRouter: () => router,
    useSearchParams: () => new URLSearchParams(address.query),
}));

const signInEmail = vi.fn();
const signInSocial = vi.fn();
vi.mock("@/lib/auth/client", async (original) => ({
    ...(await original<typeof import("@/lib/auth/client")>()),
    signIn: { email: (...args: unknown[]) => signInEmail(...args), social: (...args: unknown[]) => signInSocial(...args) },
}));
/** What Better Auth's client answers for a request that never got through (`catchAllError`) */
const lost = { data: null, error: { status: 500, statusText: "Fetch Error", message: "Fetch related error." } };

async function signInAs(email = "admin@example.com") {
    await userEvent.type(screen.getByLabelText("Email"), email);
    await userEvent.type(screen.getByLabelText("Password"), "secret-password");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("SignInForm", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        address.query = "callbackUrl=/users";
    });

    it("stays busy while the browser leaves for a provider, and is ready again when it comes back to the page as it was", async () => {
        signInSocial.mockResolvedValue({ error: null });
        renderWithIntl(<SignInForm signUpEnabled socialProviders={["google", "github"]} />);

        const google = screen.getByRole("button", { name: "Continue with Google" });
        await userEvent.click(google);
        await userEvent.click(google);
        expect(signInSocial).toHaveBeenCalledOnce();
        expect(google).toHaveAttribute("aria-busy", "true");
        expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();

        act(() => void window.dispatchEvent(new Event("pageshow")));
        expect(google).toBeEnabled();
        expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    });

    it("validates the fields before calling sign in", async () => {
        renderWithIntl(<SignInForm signUpEnabled socialProviders={[]} />);

        await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

        expect(await screen.findByText("Enter a valid email")).toBeInTheDocument();
        expect(screen.getByText("Enter your password")).toBeInTheDocument();
        expect(signInEmail).not.toHaveBeenCalled();
    });

    it("signs in and returns to the original page", async () => {
        signInEmail.mockResolvedValue({ error: null });
        renderWithIntl(<SignInForm signUpEnabled socialProviders={[]} />);

        await userEvent.type(screen.getByLabelText("Email"), "admin@example.com");
        await userEvent.type(screen.getByLabelText("Password"), "secret-password");
        await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

        expect(signInEmail).toHaveBeenCalledWith({ email: "admin@example.com", password: "secret-password" });
        expect(replace).toHaveBeenCalledWith("/users");
    });

    it("sends users with two-factor authentication to the second step, keeping the destination", async () => {
        signInEmail.mockResolvedValue({ data: { twoFactorRedirect: true }, error: null });
        renderWithIntl(<SignInForm signUpEnabled socialProviders={[]} />);

        await userEvent.type(screen.getByLabelText("Email"), "admin@example.com");
        await userEvent.type(screen.getByLabelText("Password"), "secret-password");
        await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

        expect(push).toHaveBeenCalledWith("/two-factor?callbackUrl=%2Fusers");
        expect(replace).not.toHaveBeenCalled();
    });

    it("shows a button per configured social provider", () => {
        renderWithIntl(<SignInForm signUpEnabled socialProviders={["google", "github"]} />);

        expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Continue with GitHub" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Continue with Microsoft" })).not.toBeInTheDocument();
    });

    it.each([
        ["there is no connection", lost, "No connection. Try again."],
        [
            "the provider is refused",
            { data: null, error: { status: 404, statusText: "" } },
            "Could not sign in with that account. Try again.",
        ],
    ])("says so when %s on a social button", async (_case, answer, text) => {
        signInSocial.mockResolvedValue(answer);
        renderWithIntl(<SignInForm signUpEnabled socialProviders={["google"]} />);
        await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(text);
    });

    it("keeps the e-mail and the password when there is no connection", async () => {
        signInEmail.mockResolvedValue(lost);
        renderWithIntl(<SignInForm signUpEnabled socialProviders={[]} />);
        await signInAs();

        expect(await screen.findByRole("alert")).toHaveTextContent("No connection. Try again.");
        expect(screen.getByLabelText("Password")).toHaveValue("secret-password");
    });

    it("says above the button that the e-mail or the password is wrong, and goes back to the password", async () => {
        signInEmail.mockResolvedValue({ data: null, error: { status: 401, code: "INVALID_EMAIL_OR_PASSWORD" } });
        renderWithIntl(<SignInForm signUpEnabled socialProviders={[]} />);
        await signInAs();

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("Incorrect email or password");
        // The button is ready again a moment after the message shows
        const button = await screen.findByRole("button", { name: "Sign in" });
        expect(alert.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(screen.getByLabelText("Password")).toHaveFocus();
    });

    it("says how long to wait after too many attempts", async () => {
        signInEmail.mockResolvedValue({ data: null, error: { status: 429, retryAfter: 42 } });
        renderWithIntl(<SignInForm signUpEnabled socialProviders={[]} />);
        await signInAs();

        expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts. Try again in 42 seconds.");
    });

    it("tells a password manager which field has the account", () => {
        renderWithIntl(<SignInForm signUpEnabled socialProviders={[]} />);
        expect(screen.getByLabelText("Email")).toHaveAttribute("autocomplete", "username");
        expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
    });

    it.each([
        ["callbackUrl=/invitation/a-token", "?callbackUrl=%2Finvitation%2Fa-token"],
        ["callbackUrl=https://evil.example", ""],
        ["callbackUrl=/users&callbackUrl=//evil.example", ""],
        ["", ""],
    ])("hands only a destination of this site to the pages it links to: %s", (query, handed) => {
        address.query = query;
        renderWithIntl(<SignInForm signUpEnabled socialProviders={[]} />);
        expect(screen.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", `/sign-up${handed}`);
        expect(screen.getByRole("link", { name: "Forgot password?" })).toHaveAttribute("href", `/forgot-password${handed}`);
    });

    it.each([
        ["signup_disabled", "There is no account for this e-mail. Ask an administrator for an invitation."],
        ["state_mismatch", "Could not sign in with that account. Try again."],
        // Anyone can write an address: a code we don't know only ever gets the general text
        ["toString", "Could not sign in with that account. Try again."],
        ["BANNED_USER", "This account is deactivated. Contact an administrator."],
        ["TOKEN_EXPIRED", "This confirmation link has expired. Sign in with your email and password and we’ll send you a new one."],
        [
            "INVALID_TOKEN",
            "This confirmation link isn’t valid. Sign in with your email and password: if your e-mail still has to be confirmed, we’ll send you a new link.",
        ],
        ["INVALID_TWO_FACTOR_COOKIE", "The sign-in expired. Sign in again."],
        ["TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE", "Too many wrong codes. Sign in again."],
    ])("says why the person was sent back here (%s) once: the address forgets it, the page does not", async (code, text) => {
        address.query = `callbackUrl=/users&error=${code}`;
        const { rerender } = renderWithIntl(<SignInForm signUpEnabled socialProviders={["google"]} />);
        expect(screen.getByRole("alert")).toHaveTextContent(text);
        expect(replace).toHaveBeenCalledExactlyOnceWith("/sign-in?callbackUrl=%2Fusers", { scroll: false });

        address.query = "callbackUrl=/users";
        rerender(<SignInForm signUpEnabled socialProviders={["google"]} />);
        expect(screen.getByRole("alert")).toHaveTextContent(text);

        // The next attempt has its own answer
        signInEmail.mockResolvedValue({ error: null });
        await signInAs();
        await vi.waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    });

    it("does not call a sign-in cancelled at the provider a failure", () => {
        address.query = "error=access_denied&error_description=The+user+denied+access";
        renderWithIntl(<SignInForm signUpEnabled socialProviders={["google"]} />);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(replace).toHaveBeenCalledExactlyOnceWith("/sign-in", { scroll: false });
    });
});
