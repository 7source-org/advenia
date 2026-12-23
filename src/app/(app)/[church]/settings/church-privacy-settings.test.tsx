import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { previewConsentRecipientsAction, requestConsentInBulkAction } from "./actions";
import { ChurchPrivacySettings } from "./church-privacy-settings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("./actions", () => ({
    previewConsentRecipientsAction: vi.fn(),
    requestConsentInBulkAction: vi.fn(),
    updateRequireConsentAction: vi.fn(),
    previewRetentionAction: vi.fn(),
    updateRetentionAction: vi.fn(),
}));
vi.mock("../data-protection-contact-form", () => ({ DataProtectionContactForm: () => null }));

const preview = vi.mocked(previewConsentRecipientsAction);
const send = vi.mocked(requestConsentInBulkAction);
const recipients = (count: number, digest: string) => ({ ok: true, data: { count, digest } }) as const;

beforeEach(() => vi.resetAllMocks());

async function press(name: string) {
    const user = userEvent.setup();
    renderWithIntl(
        <ChurchPrivacySettings
            churchId="c1"
            version="2028-01-01T10:00:00.000Z"
            country="BR"
            contact={null}
            canEdit
            requireConsent
            retentionMonths={null}
        />,
    );
    await user.click(screen.getByRole("button", { name }));
    return user;
}

it("says how many people will be messaged and sends to those people only once confirmed", async () => {
    preview.mockResolvedValue(recipients(12, "twelve"));
    send.mockResolvedValue({ ok: true, data: { count: 12 } });
    const user = await press("Send to all pending");
    const question = await screen.findByRole("alertdialog", { name: "Ask 12 people for consent?" });
    expect(send).not.toHaveBeenCalled();
    await user.dblClick(within(question).getByRole("button", { name: "Send requests" }));
    expect(send).toHaveBeenCalledExactlyOnceWith("c1", "all", "twelve");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
});

it("sends nothing on Cancel", async () => {
    preview.mockResolvedValue(recipients(1, "one"));
    const user = await press("Resend pending requests");
    const question = await screen.findByRole("alertdialog", { name: "Send a new link to 1 person?" });
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(send).not.toHaveBeenCalled();
});

it("shows the new number and asks again when it changed meanwhile", async () => {
    preview.mockResolvedValueOnce(recipients(12, "twelve")).mockResolvedValueOnce(recipients(13, "thirteen"));
    send.mockResolvedValueOnce({ ok: false, error: "Stale", code: "STALE_RESOURCE" }).mockResolvedValueOnce({
        ok: true,
        data: { count: 13 },
    });
    const user = await press("Send to all pending");
    await user.click(await screen.findByRole("button", { name: "Send requests" }));
    const question = await screen.findByRole("alertdialog", { name: "Ask 13 people for consent?" });
    expect(within(question).getByRole("alert")).toHaveTextContent(/nothing was sent/);
    expect(toast.success).not.toHaveBeenCalled();
    await user.click(await within(question).findByRole("button", { name: "Send requests" }));
    expect(send).toHaveBeenLastCalledWith("c1", "all", "thirteen");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
});

it("asks nothing when there is no one to message", async () => {
    preview.mockResolvedValue(recipients(0, "none"));
    await press("Send to all pending");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("0 consent requests queued"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
});

it("closes when nobody is left to message, and asks afresh the next time", async () => {
    preview
        .mockResolvedValueOnce(recipients(12, "twelve"))
        .mockResolvedValueOnce(recipients(0, "none"))
        .mockResolvedValueOnce(recipients(2, "two"));
    send.mockResolvedValue({ ok: false, error: "Stale", code: "STALE_RESOURCE" });
    const user = await press("Send to all pending");
    await user.click(await screen.findByRole("button", { name: "Send requests" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Send to all pending" }));
    const question = await screen.findByRole("alertdialog", { name: "Ask 2 people for consent?" });
    expect(within(question).queryByRole("alert")).not.toBeInTheDocument();
});
