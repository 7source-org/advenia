import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";
import { ConsentCard } from "./consent-card";

const answerConsentAction = vi.hoisted(() => vi.fn());
vi.mock("./actions", () => ({ answerConsentAction, authorizeRequestedWhatsAppAction: vi.fn() }));
vi.mock("@/components/privacy-notice-view", () => ({ PrivacyNoticeView: () => null }));
vi.mock("@/components/privacy/whatsapp-authorization-form", () => ({
    WhatsAppAuthorizationForm: () => null,
    showsWhatsAppAuthorization: () => false,
}));

const props = {
    token: "request-token",
    appUrl: "https://advenia.example.org",
    data: {
        minor: false,
        person: { name: "Maria" },
        state: "pending",
        notice: { language: "en", version: 1, church: { name: "Central" } },
    },
    authorization: {},
} as unknown as ComponentProps<typeof ConsentCard>;

async function consent(manageToken: string | null) {
    answerConsentAction.mockResolvedValue({ ok: true, data: { manageToken } });
    renderWithIntl(<ConsentCard {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Consent" }));
    await screen.findByText("Your consent was recorded.");
}

describe("ConsentCard", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("shows the whole address of the private link and copies it", async () => {
        const user = userEvent.setup();
        await consent("manage-token");

        const address = "https://advenia.example.org/consent-management/manage-token";
        expect(screen.getByText(address)).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Copy link" }));
        expect(await navigator.clipboard.readText()).toBe(address);
    });

    it("keeps the page and the Guardian's confirmation when there is no connection", async () => {
        answerConsentAction.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        renderWithIntl(
            <>
                <ConsentCard {...props} data={{ ...props.data, minor: true }} />
                <Toaster theme="light" />
            </>,
        );
        await userEvent.click(screen.getByRole("checkbox"));
        await userEvent.click(screen.getByRole("button", { name: "Consent" }));

        expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
        expect(screen.getByRole("checkbox")).toBeChecked();
        expect(answerConsentAction).toHaveBeenCalledOnce();
    });

    it("shows a person with a Login no private link", async () => {
        await consent(null);

        expect(screen.queryByText(/Keep this private link/)).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
        expect(screen.queryByText(/settings\/churches/)).not.toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Manage consent" })).toHaveAttribute("href", "/settings/churches");
    });
});
