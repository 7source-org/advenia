import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { SignInForm } from "./sign-in-form";

const replace = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace, push, refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams("callbackUrl=/users"),
}));

const signInEmail = vi.fn();
vi.mock("@/lib/auth/client", () => ({ signIn: { email: (...args: unknown[]) => signInEmail(...args) } }));

describe("SignInForm", () => {
    beforeEach(() => {
        vi.clearAllMocks();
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
});
