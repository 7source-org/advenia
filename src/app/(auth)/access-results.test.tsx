import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ManagementCard } from "./consent-management/[token]/management-card";
import { ForgotPasswordForm } from "./forgot-password/forgot-password-form";
import { ResetPasswordForm } from "./reset-password/reset-password-form";
import { StopRemindersCard } from "./stop-reminders/[token]/stop-reminders-card";
import { WhatsAppOptOutCard } from "./whatsapp-opt-out/[token]/whatsapp-opt-out-card";

// The screens whose answer replaces what asked for it. Response links, Consent and the Invitation have tests of their own.

/** Every action of these pages; each one is accepted */
const action = vi.hoisted(() => vi.fn());
vi.mock("./stop-reminders/[token]/actions", () => ({ confirmStopRemindersAction: action }));
vi.mock("./whatsapp-opt-out/[token]/actions", () => ({ confirmWhatsAppOptOutAction: action }));
vi.mock("./consent-management/[token]/actions", () => ({ revokeManagedConsentAction: action, removeManagedDataAction: action }));
vi.mock("@/components/privacy/whatsapp-authorization-form", () => ({
    WhatsAppAuthorizationForm: () => null,
    showsWhatsAppAuthorization: () => false,
}));
vi.mock("@/lib/auth/client", () => ({
    authClient: {
        requestPasswordReset: async () => ({ error: null }),
        resetPassword: async () => ({ error: { status: 400, code: "INVALID_TOKEN" } }),
    },
}));
vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => ({ replace: vi.fn() }),
    useSearchParams: () => new URLSearchParams(),
}));

const type = (label: string, text: string) => userEvent.type(screen.getByLabelText(label), text);
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const newPassword = "Choose a new password";
const person = { name: "Maria" };
const reminders = { language: "en", person, receiveReminders: true } as const;
const whatsApp = { language: "en", person, receiveWhatsApp: true, optedOut: false, guardian: false } as const;
const management = (
    <ManagementCard
        {...({
            token: "a-token",
            data: { church: "Central", person, consent: { state: "given" }, whatsAppDestinations: null },
            notices: null,
            authorization: {},
        } as unknown as ComponentProps<typeof ManagementCard>)}
    />
);

const screens: Record<string, { page: ReactElement; act: () => Promise<void>; title: string }> = {
    "stopping reminders": {
        page: <StopRemindersCard token="a-token" view={reminders} />,
        act: () => press("Stop reminders"),
        title: "Reminders are off",
    },
    "turning WhatsApp off": {
        page: <WhatsAppOptOutCard token="a-token" view={whatsApp} />,
        act: () => press("Turn off WhatsApp"),
        title: "WhatsApp notifications are off",
    },
    "revoking consent": {
        page: management,
        act: async () => {
            await press("Revoke consent");
            await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" }));
        },
        title: "Your consent was revoked",
    },
    "removing one's data": {
        page: management,
        act: async () => {
            await press("Remove my data from this Church");
            await type("Type Central to confirm removal", "Central");
            await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove my data from this Church" }));
        },
        title: "Your data was removed from this Church",
    },
    "asking for a password link": {
        page: <ForgotPasswordForm />,
        act: async () => {
            await type("Email", "maria@example.com");
            await press("Send link");
        },
        title: "Check your e-mail",
    },
    "a password link found dead": {
        page: <ResetPasswordForm token="a-token" title={newPassword} signedInAs={null} welcome={null} />,
        act: async () => {
            await type("New password", "a-long-password");
            await type("Confirm password", "a-long-password");
            await press("Save password");
            await screen.findByText(/This link is invalid or has expired/);
        },
        title: newPassword,
    },
};

beforeEach(() => void action.mockResolvedValue({ ok: true, data: {} }));

it.each(Object.entries(screens))(
    "%s: the result replaces the content and its title takes the focus",
    async (_name, { page, act, title }) => {
        renderWithIntl(page);
        await act();

        const result = await screen.findByRole("heading", { level: 1, name: title });
        await waitFor(() => expect(result).toHaveFocus());
        // Announced by the focus alone
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    },
);

it.each([
    ["reminders", <StopRemindersCard key="1" token="a-token" view={{ ...reminders, receiveReminders: false }} />, "Reminders are off"],
    ["WhatsApp", <WhatsAppOptOutCard key="2" token="a-token" view={{ ...whatsApp, optedOut: true }} />, "WhatsApp notifications are off"],
])("opened with %s already off: says so and leaves the focus alone", async (_name, page, title) => {
    renderWithIntl(page);
    expect(screen.getByRole("heading", { level: 1, name: title })).not.toHaveFocus();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
