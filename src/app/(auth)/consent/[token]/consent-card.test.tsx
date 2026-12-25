import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, createElement } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";
import { ConsentCard } from "./consent-card";

const answerConsentAction = vi.hoisted(() => vi.fn());
vi.mock("./actions", () => ({ answerConsentAction, authorizeRequestedWhatsAppAction: vi.fn() }));
/** What the server gives when the page is read again */
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => ({ refresh }),
}));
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
        notice: { language: "en", version: 1, church: { name: "Central" } },
    },
    authorization: {},
} as unknown as ComponentProps<typeof ConsentCard>;

async function consent(manageToken: string | null) {
    answerConsentAction.mockResolvedValue({ ok: true, data: { manageToken } });
    renderWithIntl(<ConsentCard {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Consent" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Your consent was recorded" })).toHaveFocus());
}

describe("ConsentCard", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });
    afterEach(() => void toast.dismiss());

    it("a refusal: its result replaces the notice and takes the focus", async () => {
        answerConsentAction.mockResolvedValue({ ok: true, data: null });
        renderWithIntl(<ConsentCard {...props} notice="Version 1" />);
        await userEvent.click(screen.getByRole("button", { name: "Refuse" }));
        await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Refuse" }));

        const title = await screen.findByRole("heading", { level: 1, name: "Your refusal was recorded" });
        await waitFor(() => expect(title).toHaveFocus());
        expect(screen.queryByText("Version 1")).not.toBeInTheDocument();
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it.each(["Consent", "Refuse"])("%s, once the notice changed: shows the new one, says so and sends nothing again", async (name) => {
        answerConsentAction.mockResolvedValue({ ok: false, error: "Read it again", code: "CONSENT_NOTICE_CHANGED" });
        const minor = { ...props.data, minor: true };
        const { rerender } = renderWithIntl(<ConsentCard {...props} data={minor} notice="Old text" whatChanged={null} />);
        refresh.mockImplementation(() =>
            rerender(
                <ConsentCard
                    {...props}
                    data={{ ...minor, notice: { ...minor.notice, version: 2 } }}
                    notice="New text"
                    whatChanged={createElement("p", null, "A new contact")}
                />,
            ),
        );
        const press = async () => {
            await userEvent.click(await screen.findByRole("button", { name }));
            if (name === "Refuse") await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name }));
        };
        await userEvent.click(screen.getByRole("checkbox"));
        await press();

        const changed = await screen.findByText(/The privacy notice changed while the page was open, so nothing was sent\. Version 2/);
        await waitFor(() => expect(changed).toHaveFocus());
        expect(changed).toContainElement(screen.getByText("A new contact"));
        expect(screen.getByText("New text")).toBeInTheDocument();
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
        expect(screen.getByRole("checkbox")).toBeChecked();
        expect(answerConsentAction).toHaveBeenCalledOnce();

        await press();
        expect(answerConsentAction).toHaveBeenLastCalledWith(
            "request-token",
            { language: "en", version: 2, guardianConfirmed: true },
            name === "Consent",
        );
    });

    it("asks a Guardian to confirm before anything is sent: the box says so and takes the focus", async () => {
        answerConsentAction.mockResolvedValue({ ok: true, data: { manageToken: null } });
        renderWithIntl(<ConsentCard {...props} data={{ ...props.data, minor: true }} />);
        await userEvent.click(screen.getByRole("button", { name: "Consent" }));

        const box = screen.getByRole("checkbox", { name: "I confirm I am their Guardian" });
        await waitFor(() => expect(box).toHaveFocus());
        expect(box).toHaveAccessibleDescription("Confirm you are this minor’s Guardian.");
        expect(answerConsentAction).not.toHaveBeenCalled();

        await userEvent.keyboard(" ");
        await userEvent.click(screen.getByRole("button", { name: "Consent" }));
        expect(answerConsentAction).toHaveBeenCalledExactlyOnceWith(
            "request-token",
            expect.objectContaining({ guardianConfirmed: true }),
            true,
        );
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
