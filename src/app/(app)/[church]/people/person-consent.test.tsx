import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";
import type { PersonView } from "./person-view";

const { copyConsentLinkAction, requestConsentAction } = vi.hoisted(() => ({
    copyConsentLinkAction: vi.fn(),
    requestConsentAction: vi.fn(),
}));

vi.mock("./actions", () => ({ copyConsentLinkAction, requestConsentAction }));
vi.mock("next/navigation", async (actual) => ({
    ...(await actual<typeof import("next/navigation")>()),
    useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import { PersonConsent } from "./person-consent";

const person: PersonView = {
    id: "person-1",
    name: "Ana Lima",
    photo: null,
    email: "ana@example.org",
    phone: null,
    churchOffice: null,
    active: true,
    guest: false,
    guestFrom: null,
    minor: false,
    hasLogin: false,
    churchAdministrator: false,
    unavailabilityCount: 0,
    ministries: [],
    consent: { state: "pending", sentAt: null, expiresAt: null },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
};

const CONSENT_URL = "https://advenia.example.org/consent/token-123";

describe("PersonConsent (PE-09)", () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
        vi.unstubAllGlobals();
    });

    it("starts copying inside the click gesture before the server responds", async () => {
        const user = userEvent.setup();
        let resolveAction!: (value: { ok: true; data: { url: string } }) => void;
        copyConsentLinkAction.mockReturnValueOnce(
            new Promise((resolve) => {
                resolveAction = resolve;
            }),
        );

        const write = vi.fn(async (items: { items: Record<string, Promise<Blob>> }[]) => {
            const blob = await items[0]!.items["text/plain"]!;
            expect(await blob.text()).toBe(CONSENT_URL);
        });
        vi.stubGlobal(
            "ClipboardItem",
            class {
                constructor(readonly items: Record<string, Promise<Blob>>) {}
            },
        );
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });

        renderWithIntl(
            <>
                <PersonConsent churchId="church-1" person={person} />
                <Toaster theme="light" />
            </>,
        );

        await user.click(screen.getByRole("button", { name: "Copy link" }));

        // Safari requires clipboard.write to start synchronously inside the click gesture, before awaiting the server
        expect(write).toHaveBeenCalledTimes(1);

        resolveAction({ ok: true, data: { url: CONSENT_URL } });
        expect(await screen.findByText("Link copied. This copy was recorded.")).toBeInTheDocument();
    });

    it("shows the link selected to copy by hand when copying fails or without HTTPS", async () => {
        const user = userEvent.setup();
        copyConsentLinkAction.mockResolvedValueOnce({ ok: true, data: { url: CONSENT_URL } });
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });

        renderWithIntl(
            <>
                <PersonConsent churchId="church-1" person={person} />
                <Toaster theme="light" />
            </>,
        );

        await user.click(screen.getByRole("button", { name: "Copy link" }));

        const field = (await screen.findByLabelText("Consent link")) as HTMLInputElement;
        expect(field).toHaveValue(CONSENT_URL);
        expect(field).toHaveAttribute("readonly");
        await waitFor(() => {
            expect(field.selectionStart).toBe(0);
            expect(field.selectionEnd).toBe(CONSENT_URL.length);
        });
        expect(screen.getByText(/copy it with the keyboard or the browser/i)).toBeInTheDocument();
    });

    it("explains why consent cannot be requested when the person has no contact", () => {
        renderWithIntl(<PersonConsent churchId="church-1" person={{ ...person, email: null, phone: null }} />);
        expect(screen.getByRole("button", { name: "Resend" })).toBeDisabled();
        expect(screen.getByText("Add an e-mail or phone to send a consent request.")).toBeInTheDocument();
    });

    it("explains why consent cannot be requested when a minor’s Guardian has no contact", () => {
        renderWithIntl(
            <PersonConsent
                churchId="church-1"
                person={{ ...person, minor: true, email: null, phone: null, guardian: { name: "Maria", email: null, phone: null } }}
            />,
        );
        expect(screen.getByRole("button", { name: "Resend" })).toBeDisabled();
        expect(screen.getByText("Add a Guardian’s e-mail or phone to send a consent request.")).toBeInTheDocument();
    });

    it("shows the language name rather than the locale code in the consent proof", () => {
        renderWithIntl(
            <PersonConsent
                churchId="church-1"
                person={{
                    ...person,
                    consent: {
                        state: "given",
                        sentAt: null,
                        expiresAt: null,
                        date: "2026-03-01T12:00:00.000Z",
                        version: 2,
                        language: "pt-BR",
                        givenBy: "person",
                        channel: "email",
                    },
                }}
            />,
        );
        expect(screen.getByText(/version 2 · Português \(Brasil\)/)).toBeInTheDocument();
        expect(screen.queryByText(/pt-BR/)).not.toBeInTheDocument();
    });
});
