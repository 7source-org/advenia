import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import en from "../../../../messages/en.json";
import es419 from "../../../../messages/es-419.json";
import ptBR from "../../../../messages/pt-BR.json";
import { FormDialog } from "@/components/form-dialog";
import { DeliveryLogFilters } from "../[church]/delivery-log/delivery-log-filters";
import { ReportFilters } from "../[church]/reports/report-filters";
import { RetentionSetting } from "../[church]/settings/retention-setting";
import { CreateWebhookForm } from "../[church]/webhooks/create-webhook-form";
import { EventLabel } from "../[church]/webhooks/event-label";
import { InviteUserForm } from "../users/invite-user-form";
import { AccountData } from "./account-data";
import { removeAvatarAction, uploadAvatarAction } from "./actions";
import { EmailChangeDialog } from "./email-change-dialog";
import { ProfileCard } from "./profile-card";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/central/reports",
    useSearchParams: () => new URLSearchParams(),
}));

vi.mock("./actions", () => ({
    saveProfileAction: vi.fn(),
    uploadAvatarAction: vi.fn(),
    removeAvatarAction: vi.fn(),
    requestEmailChangeAction: vi.fn(),
    deleteAccountAction: vi.fn(),
}));

vi.mock("../[church]/settings/actions", () => ({
    previewRetentionAction: vi.fn(),
    updateRetentionAction: vi.fn(),
}));

vi.mock("../[church]/webhooks/actions", () => ({
    createWebhookAction: vi.fn(),
}));

vi.mock("../users/actions", () => ({
    inviteUserAction: vi.fn(),
}));

beforeEach(() => {
    vi.clearAllMocks();
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("SE-24: account data buttons spacing and wrapping", () => {
    it("places the three account data links in a wrapping flex container with a gap", () => {
        renderWithIntl(<AccountData email="ana@example.org" />);
        const myChurches = screen.getByRole("link", { name: "My Churches" });
        const container = myChurches.parentElement;
        expect(container).toHaveClass("flex", "flex-wrap", "gap-2");
    });
});

describe("SE-33: one's own photo is framed as a Person's is", () => {
    function stubImageAndCanvas() {
        vi.stubGlobal("URL", {
            ...URL,
            createObjectURL: vi.fn(() => "blob:photo"),
            revokeObjectURL: vi.fn(),
        });
        class FakeImage {
            naturalWidth = 448;
            naturalHeight = 224;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            set src(_value: string) {
                queueMicrotask(() => this.onload?.());
            }
        }
        vi.stubGlobal("Image", FakeImage);
        vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
            drawImage: vi.fn(),
        } as unknown as CanvasRenderingContext2D);
        vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
            cb(new Blob(["framed"], { type: "image/webp" }));
        });
    }

    it("opens the framing step before uploading the avatar and removes it through removeAvatarAction", async () => {
        stubImageAndCanvas();
        vi.mocked(uploadAvatarAction).mockResolvedValue({ ok: true, data: { image: "/api/v1/users/u1/avatar?v=1" } });
        vi.mocked(removeAvatarAction).mockResolvedValue({ ok: true, data: undefined });

        renderWithIntl(
            <ProfileCard
                profile={{
                    personId: "p1",
                    name: "Ana Silva",
                    email: "ana@example.org",
                    image: "/api/v1/users/u1/avatar?v=0",
                    phone: null,
                    phoneCountry: null,
                    birthDate: null,
                }}
                emailChangeError={null}
            />,
        );

        const input = document.getElementById("profile-photo") as HTMLInputElement | null;
        expect(input).not.toBeNull();
        fireEvent.change(input!, { target: { files: [new File(["raw"], "me.png", { type: "image/png" })] } });

        // Framing UI appears before any upload is sent
        expect(await screen.findByRole("group", { name: "Photo framing" })).toBeInTheDocument();
        expect(uploadAvatarAction).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole("button", { name: "Use this photo" }));
        await waitFor(() => expect(uploadAvatarAction).toHaveBeenCalledOnce());
        const sent = vi.mocked(uploadAvatarAction).mock.calls[0]![0];
        expect(sent).toBeInstanceOf(FormData);
        expect(sent.get("file")).toBeInstanceOf(File);

        await userEvent.click(screen.getByRole("button", { name: "Remove photo" }));
        const confirm = await screen.findByRole("alertdialog", { name: "Remove your photo?" });
        await userEvent.click(within(confirm).getByRole("button", { name: "Remove picture" }));
        await waitFor(() => expect(removeAvatarAction).toHaveBeenCalledOnce());
    });
});

describe("SE-31: input and copy details", () => {
    it("associates the retention label with its Select via htmlFor/id", () => {
        renderWithIntl(<RetentionSetting churchId="c1" version="2026-01-01T00:00:00.000Z" initial={12} />);
        const label = screen.getByText("Retention period");
        const trigger = screen.getByRole("combobox", { name: "Retention period" });
        expect(label.tagName).toBe("LABEL");
        expect(label).toHaveAttribute("for", trigger.id);
        expect(trigger.id).toBeTruthy();
    });

    it("names the Report filter region 'Filters' rather than 'Period'", () => {
        renderWithIntl(
            <ReportFilters
                presets={[{ key: "thisMonth", from: "2026-04-01", to: "2026-04-30" }]}
                ministries={[]}
                filters={{ from: "2026-04-01", to: "2026-04-30", ministryId: [], includeGuests: true }}
            />,
        );
        expect(screen.getByRole("search", { name: "Filters" })).toBeInTheDocument();
    });

    it("gives both Delivery log selects visible labels", () => {
        renderWithIntl(<DeliveryLogFilters ministries={[{ id: "m1", name: "Sound" }]} filters={{}} />);
        const statusLabel = screen.getByText("Status", { selector: "label" });
        const ministryLabel = screen.getByText("Ministry", { selector: "label" });
        const statusTrigger = screen.getByRole("combobox", { name: "Status" });
        const ministryTrigger = screen.getByRole("combobox", { name: "Ministry" });
        expect(statusLabel).toHaveAttribute("for", statusTrigger.id);
        expect(ministryLabel).toHaveAttribute("for", ministryTrigger.id);
    });

    it("disables spellCheck on e-mail and webhook URL inputs and uses an example placeholder ending in …", async () => {
        const user = userEvent.setup();
        const invite = renderWithIntl(
            <FormDialog open onOpenChange={vi.fn()}>
                <InviteUserForm />
            </FormDialog>,
        );
        expect(screen.getByLabelText("Email")).toHaveAttribute("spellcheck", "false");
        invite.unmount();

        const webhook = renderWithIntl(
            <FormDialog open onOpenChange={vi.fn()}>
                <CreateWebhookForm churchId="c1" onCreated={vi.fn()} />
            </FormDialog>,
        );
        const webhookUrl = screen.getByLabelText("URL");
        expect(webhookUrl).toHaveAttribute("spellcheck", "false");
        expect(webhookUrl.getAttribute("placeholder")).toMatch(/^https:\/\/.+…$/);
        webhook.unmount();

        renderWithIntl(<EmailChangeDialog email="ana@example.org" error={null} />);
        await user.click(screen.getByRole("button", { name: "Change" }));
        expect(await screen.findByLabelText("New e-mail")).toHaveAttribute("spellcheck", "false");
    });

    it("marks technical event types with translate='no'", () => {
        renderWithIntl(<EventLabel type="church.updated" />);
        expect(screen.getByText("church.updated")).toHaveAttribute("translate", "no");
    });

    it("uses a non-breaking space before MB and example placeholders ending in … in all locales", () => {
        for (const catalog of [en, ptBR, es419]) {
            expect(catalog.Settings.avatarDescription).toContain("\u00a0MB");
            expect(catalog.Churches.import.fileHint).toContain("\u00a0MB");
            expect(catalog.ChurchExport.download).toContain("\u00a0MB");
            expect(catalog.Churches.searchPlaceholder).toMatch(/…$/);
            expect(catalog.Churches.countryPlaceholder).toMatch(/…$/);
            expect(catalog.Churches.timeZonePlaceholder).toMatch(/…$/);
            expect(catalog.AuditLog.filterPlaceholder).toMatch(/…$/);
        }
    });
});
