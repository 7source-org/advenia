import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { CurrentPage, nextPageOnItsWay } from "@test/helpers/next-page";
import { renderWithIntl } from "@test/helpers/render";
import { SignUpForm } from "./(signed-out)/sign-up/sign-up-form";
import { TwoFactorForm } from "./(signed-out)/two-factor/two-factor-form";
import { AcceptAsInvitee } from "./invitation/[token]/accept-as-invitee";
import { AcceptWithPasswordForm } from "./invitation/[token]/accept-with-password-form";
import { InvitationFrame } from "./invitation/[token]/invitation-frame";
import { SwitchAccount } from "./invitation/[token]/switch-account";
import { ResetPasswordForm } from "./reset-password/reset-password-form";
import { SignInForm } from "./sign-in/sign-in-form";

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => router,
    useSearchParams: () => new URLSearchParams(),
}));

/** Every call of Better Auth's client that these pages make; each one is accepted. */
const auth = vi.hoisted(() => vi.fn(async (): Promise<unknown> => ({ data: null, error: null })));
vi.mock("@/lib/auth/client", () => ({
    signIn: { email: auth },
    signUp: { email: auth },
    signOut: auth,
    authClient: { resetPassword: auth, twoFactor: { verifyTotp: auth } },
}));
const acceptInvitationAction = vi.hoisted(() => vi.fn());
vi.mock("./invitation/[token]/actions", () => ({ acceptInvitationAction, declineInvitationAction: vi.fn() }));

const type = (label: string, text: string) => userEvent.type(screen.getByLabelText(label), text);
const password = "a-long-password";
const newPassword = "Choose a new password";
const inInvitation = (way: ReactNode) => (
    <InvitationFrame token="a-token" church="Central" description="">
        {way}
    </InvitationFrame>
);
const accepting = { token: "a-token", church: "Central" };

const pages = {
    "sign in": {
        page: <SignInForm signUpEnabled socialProviders={[]} />,
        fill: async () => {
            await type("Email", "rosa@example.com");
            await type("Password", password);
        },
        button: "Sign in",
    },
    "sign up": {
        page: <SignUpForm requireVerification={false} />,
        fill: async () => {
            await type("Name", "Rosa");
            await type("Email", "rosa@example.com");
            await type("Password", password);
            await type("Confirm password", password);
        },
        button: "Sign up",
    },
    "the second factor": { page: <TwoFactorForm />, fill: () => type("Authentication code", "123456"), button: "Verify" },
    "a new password": {
        page: <ResetPasswordForm token="a-token" title={newPassword} signedInAs={null} welcome={null} />,
        fill: async () => {
            await type("New password", password);
            await type("Confirm password", password);
        },
        button: "Save password",
    },
    "accepting an Invitation with a new password": {
        page: inInvitation(<AcceptWithPasswordForm {...accepting} email="rosa@example.com" />),
        fill: async () => {
            await type("Choose a password", password);
            await type("Confirm password", password);
        },
        button: "Accept and sign in",
    },
    "accepting an Invitation as the person invited": {
        page: inInvitation(<AcceptAsInvitee {...accepting} email="rosa@example.com" />),
        fill: async () => undefined,
        button: "Accept",
    },
    "signing out of another account": {
        page: inInvitation(<SwitchAccount email="rosa@example.com" signedInAs="ana@example.com" />),
        fill: async () => undefined,
        button: "Sign out",
    },
};

beforeEach(() => {
    vi.clearAllMocks();
    acceptInvitationAction.mockResolvedValue({ ok: true, data: { slug: "central" } });
    for (const navigate of Object.values(router)) navigate.mockImplementation(nextPageOnItsWay);
});

it.each(Object.entries(pages))(
    "%s: the button stays busy until the next page arrives, and a second click does nothing",
    async (_name, { page, fill, button }) => {
        renderWithIntl(<CurrentPage>{page}</CurrentPage>);
        await fill();
        const submit = screen.getByRole("button", { name: button });
        await userEvent.click(submit);
        await waitFor(() => expect(Object.values(router).flatMap(({ mock }) => mock.calls)).not.toHaveLength(0));

        // Whatever ended with the answer has had the time to show it
        await new Promise((resolve) => setTimeout(resolve, 50));
        await userEvent.click(submit);
        expect([...auth.mock.calls, ...acceptInvitationAction.mock.calls]).toHaveLength(1);
        expect(submit).toHaveAttribute("aria-busy", "true");
    },
);
