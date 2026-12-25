import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";
import { SignInForm } from "./sign-in-form";

const replace = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace, push, refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams("callbackUrl=/users"),
}));

const signInEmail = vi.fn();
const signInSocial = vi.fn();
vi.mock("@/lib/auth/client", async (original) => ({
    ...(await original<typeof import("@/lib/auth/client")>()),
    signIn: { email: (...args: unknown[]) => signInEmail(...args), social: (...args: unknown[]) => signInSocial(...args) },
}));
/** What Better Auth's client answers for a request that never got through (`catchAllError`) */
const lost = { data: null, error: { status: 500, statusText: "Fetch Error", message: "Fetch related error." } };

// Sonner keeps its toasts outside React: one left open would show in the next test
afterEach(() => void toast.dismiss());

describe("SignInForm", () => {
    beforeEach(() => {
        vi.clearAllMocks();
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
        renderWithIntl(
            <>
                <SignInForm signUpEnabled socialProviders={["google"]} />
                <Toaster theme="light" />
            </>,
        );
        await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));

        expect(await screen.findByText(text)).toBeInTheDocument();
    });

    it("keeps the e-mail and the password when there is no connection", async () => {
        signInEmail.mockResolvedValue(lost);
        renderWithIntl(
            <>
                <SignInForm signUpEnabled socialProviders={[]} />
                <Toaster theme="light" />
            </>,
        );
        await userEvent.type(screen.getByLabelText("Email"), "admin@example.com");
        await userEvent.type(screen.getByLabelText("Password"), "secret-password");
        await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

        expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
        expect(screen.getByLabelText("Password")).toHaveValue("secret-password");
    });
});
