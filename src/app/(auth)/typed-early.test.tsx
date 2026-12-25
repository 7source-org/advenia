import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import { SignUpForm } from "./(signed-out)/sign-up/sign-up-form";
import { TwoFactorForm } from "./(signed-out)/two-factor/two-factor-form";
import { ForgotPasswordForm } from "./forgot-password/forgot-password-form";
import { AcceptWithPasswordForm } from "./invitation/[token]/accept-with-password-form";
import { InvitationFrame } from "./invitation/[token]/invitation-frame";
import { ResetPasswordForm } from "./reset-password/reset-password-form";
import { SignInForm } from "./sign-in/sign-in-form";

vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams(),
}));

/** Whatever each page sends, by the call it makes */
const sent = vi.hoisted(() => vi.fn(async (..._input: unknown[]): Promise<unknown> => ({ data: null, error: null })));
vi.mock("@/lib/auth/client", () => ({
    signIn: { email: sent },
    signUp: { email: sent },
    authClient: { resetPassword: sent, requestPasswordReset: sent, twoFactor: { verifyTotp: sent } },
}));
vi.mock("./invitation/[token]/actions", () => ({
    acceptInvitationAction: async (_token: string, input: unknown) => {
        await sent(input);
        return { ok: true, data: { slug: "central" } };
    },
    declineInvitationAction: vi.fn(),
}));

const password = "a-long-password";
const email = "rosa@example.com";
const newPassword = "Choose a new password";
type Page = { page: ReactElement; typed: Record<string, string>; button: string; expected: object };
const pages: Record<string, Page> = {
    "sign in": {
        page: <SignInForm signUpEnabled socialProviders={[]} />,
        typed: { Email: email, Password: password },
        button: "Sign in",
        expected: { email, password },
    },
    "sign up": {
        page: <SignUpForm requireVerification={false} />,
        typed: { Name: "Rosa", Email: email, Password: password, "Confirm password": password },
        button: "Sign up",
        expected: { name: "Rosa", email, password },
    },
    "forgot password": { page: <ForgotPasswordForm />, typed: { Email: email }, button: "Send link", expected: { email } },
    "the second factor": {
        page: <TwoFactorForm />,
        typed: { "Authentication code": "123456" },
        button: "Verify",
        expected: { code: "123456" },
    },
    "a new password": {
        page: <ResetPasswordForm token="a-token" title={newPassword} signedInAs={null} welcome={null} />,
        typed: { "New password": password, "Confirm password": password },
        button: "Save password",
        expected: { newPassword: password },
    },
    "an Invitation": {
        page: (
            <InvitationFrame token="a-token" church="Central" description="">
                <AcceptWithPasswordForm token="a-token" church="Central" email={email} />
            </InvitationFrame>
        ),
        typed: { "Choose a password": password, "Confirm password": password },
        button: "Accept and sign in",
        expected: { password },
    },
};

// React leaves early text on the screen without telling the form, which erased it at its next render: found in
// churches.spec.ts, where the first password of an Invitation was sometimes empty
let root: Root | undefined;
afterEach(() => {
    act(() => root?.unmount());
    document.body.innerHTML = "";
    vi.clearAllMocks();
});

it.each(Object.entries(pages))(
    "%s: keeps and sends what was typed before the page was interactive",
    async (_name, { page, typed, button, expected }) => {
        const app = (
            <NextIntlClientProvider locale="en" timeZone="UTC" messages={en}>
                {page}
            </NextIntlClientProvider>
        );
        const container = document.body.appendChild(document.createElement("div"));
        container.innerHTML = renderToString(app);
        // Only the server's HTML is there: a person types, or a password manager fills in, and cannot trigger a native POST
        expect(screen.getByRole("button", { name: button })).toBeDisabled();
        for (const [label, text] of Object.entries(typed)) (screen.getByLabelText(label) as HTMLInputElement).value = text;

        await act(async () => void (root = hydrateRoot(container, app)));
        expect(screen.getByRole("button", { name: button })).toBeEnabled();
        const kept = Object.keys(typed).map((label) => [label, (screen.getByLabelText(label) as HTMLInputElement).value]);
        expect(Object.fromEntries(kept)).toEqual(typed);
        await userEvent.click(screen.getByRole("button", { name: button }));
        await vi.waitFor(() => expect(sent).toHaveBeenCalledOnce());
        expect(sent.mock.calls[0]![0]).toMatchObject(expected);
    },
);
