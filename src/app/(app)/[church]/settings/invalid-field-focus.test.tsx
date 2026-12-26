import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FormDialog } from "@/components/form-dialog";
import { renderWithIntl } from "@test/helpers/render";
import { startChurchImportAction } from "../../churches/actions";
import { ImportChurchForm } from "../../churches/import-church-form";
import { saveProfileAction } from "../../settings/actions";
import { ProfileCard } from "../../settings/profile-card";
import { CreateWebhookForm } from "../webhooks/create-webhook-form";
import { ChurchSettingsForm } from "./church-settings-form";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./actions", () => ({ updateChurchSettingsAction: vi.fn() }));
vi.mock("../../churches/actions", () => ({
    listCountriesAction: vi.fn().mockResolvedValue({ ok: true, data: [{ code: "BR", name: "Brazil", timeZones: ["America/Sao_Paulo"] }] }),
    startChurchImportAction: vi.fn(),
}));
vi.mock("../../settings/actions", () => ({
    saveProfileAction: vi.fn(),
    uploadAvatarAction: vi.fn(),
    removeAvatarAction: vi.fn(),
}));
vi.mock("../webhooks/actions", () => ({ createWebhookAction: vi.fn() }));

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

it("focuses the country and time zone comboboxes when invalid", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithIntl(
        <ChurchSettingsForm
            church={{
                id: "c1",
                slug: "central",
                name: "Central",
                country: "",
                countryName: "",
                timeZone: "",
                defaultLanguage: "en",
                version: "2028-01-01T10:00:00.000Z",
            }}
            detectedTimeZone={null}
        />,
    );
    await user.type(screen.getByLabelText("Name"), "!");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(screen.getByLabelText("Country")).toHaveFocus());
    unmount();

    renderWithIntl(
        <ChurchSettingsForm
            church={{
                id: "c1",
                slug: "central",
                name: "Central",
                country: "BR",
                countryName: "Brazil",
                timeZone: "",
                defaultLanguage: "en",
                version: "2028-01-01T10:00:00.000Z",
            }}
            detectedTimeZone={null}
        />,
    );
    await user.type(screen.getByLabelText("Name"), "!");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(screen.getByLabelText("Time zone")).toHaveFocus());
});

it("focuses the profile phone when the server refuses it", async () => {
    vi.mocked(saveProfileAction).mockResolvedValueOnce({ ok: false, code: "PHONE_INVALID", error: "Invalid phone" });
    const user = userEvent.setup();
    renderWithIntl(
        <ProfileCard
            profile={{
                personId: "p1",
                name: "Ada",
                email: "ada@example.org",
                image: null,
                phone: null,
                phoneCountry: "BR",
                birthDate: null,
            }}
            emailChangeError={null}
        />,
    );
    await user.type(screen.getByLabelText("Phone (optional)"), "123");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(screen.getByLabelText("Phone (optional)")).toHaveFocus());
});

it("focuses the first webhook event checkbox when no event is selected", async () => {
    const user = userEvent.setup();
    renderWithIntl(
        <FormDialog open onOpenChange={() => {}}>
            <CreateWebhookForm churchId="c1" onCreated={vi.fn()} />
        </FormDialog>,
    );
    await user.type(screen.getByLabelText("URL"), "https://example.org/hook");
    await user.click(screen.getByRole("button", { name: "Create endpoint" }));
    await waitFor(() => expect(screen.getAllByRole("checkbox")[0]).toHaveFocus());
});

it("focuses the import file chooser when missing, and the slug field when an import refuses the slug", async () => {
    class MockXHR {
        upload = { onprogress: null as null | ((e: unknown) => void) };
        status = 201;
        response = {
            id: "up-1",
            fileName: "central.advenia",
            contentType: "application/octet-stream",
            size: 1024,
            createdAt: "2028-01-01T10:00:00.000Z",
        };
        onload: null | (() => void) = null;
        onerror: null | (() => void) = null;
        onabort: null | (() => void) = null;
        responseType = "";
        open() {}
        setRequestHeader() {}
        abort() {}
        send() {
            queueMicrotask(() => this.onload?.());
        }
    }
    vi.stubGlobal("XMLHttpRequest", MockXHR);
    vi.mocked(startChurchImportAction).mockResolvedValueOnce({
        ok: false,
        code: "CHURCH_IMPORT_SLUG_TAKEN",
        error: "Address already in use",
        details: { slug: "central", sourceChurchName: "Central" },
    });
    const user = userEvent.setup();
    renderWithIntl(
        <FormDialog open onOpenChange={() => {}}>
            <ImportChurchForm maxSizeMb={50} appUrl="https://advenia.test" />
        </FormDialog>,
    );

    await user.click(screen.getByRole("button", { name: "Import Church" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Choose file" })).toHaveFocus());

    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user.upload(input, new File(["encrypted"], "central.advenia", { type: "application/octet-stream" }));
    await screen.findByText("central.advenia was uploaded");
    await user.type(screen.getByLabelText("Export password"), "a long export password");
    await user.click(screen.getByRole("button", { name: "Import Church" }));
    await waitFor(() => expect(screen.getByLabelText("New address")).toHaveFocus());
});
