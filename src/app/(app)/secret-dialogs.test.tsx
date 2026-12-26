import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";

const { createApiKeyAction, createWebhookAction, generateBackupCodes } = vi.hoisted(() => ({
    createApiKeyAction: vi.fn(),
    createWebhookAction: vi.fn(),
    generateBackupCodes: vi.fn(),
}));

vi.mock("next/navigation", async (actual) => ({
    ...(await actual<typeof import("next/navigation")>()),
    useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("./api-keys/actions", () => ({ createApiKeyAction }));
vi.mock("./[church]/webhooks/actions", () => ({ createWebhookAction }));
vi.mock("@/lib/auth/client", () => ({
    authClient: { twoFactor: { enable: vi.fn(), disable: vi.fn(), generateBackupCodes, verifyTotp: vi.fn() } },
}));

// Preload lazy dialog forms so tests don't wait for dynamic imports
import "./api-keys/create-api-key-form";
import "./[church]/webhooks/create-webhook-form";
import { CreateApiKeyDialog } from "./api-keys/create-api-key-dialog";
import { CreateWebhookDialog } from "./[church]/webhooks/create-webhook-dialog";
import { TwoFactorCard } from "./settings/two-factor-card";

const BACKUP_CODES = ["code-1111", "code-2222", "code-3333", "code-4444"];

async function openApiKeySecret(user: ReturnType<typeof userEvent.setup>) {
    createApiKeyAction.mockResolvedValueOnce({ ok: true, data: { key: "sk_test_secret_123" } });
    renderWithIntl(
        <>
            <CreateApiKeyDialog />
            <Toaster theme="light" />
        </>,
    );
    await user.click(screen.getByRole("button", { name: "New API key" }));
    await user.type(await screen.findByLabelText("Name"), "CI key");
    await user.click(screen.getByRole("button", { name: "Create key" }));
    return screen.findByRole("dialog", { name: "Copy your API key" });
}

async function openWebhookSecret(user: ReturnType<typeof userEvent.setup>) {
    createWebhookAction.mockResolvedValueOnce({ ok: true, data: { secret: "whsec_test_secret_456" } });
    renderWithIntl(
        <>
            <CreateWebhookDialog churchId="church-1" />
            <Toaster theme="light" />
        </>,
    );
    await user.click(screen.getByRole("button", { name: "New endpoint" }));
    await user.type(await screen.findByLabelText("URL"), "https://hooks.example.org/advenia");
    await user.click(screen.getAllByRole("checkbox")[0]!);
    await user.click(screen.getByRole("button", { name: "Create endpoint" }));
    return screen.findByRole("dialog", { name: "Endpoint created" });
}

async function openBackupCodesSecret(user: ReturnType<typeof userEvent.setup>) {
    generateBackupCodes.mockResolvedValueOnce({ data: { backupCodes: BACKUP_CODES }, error: null });
    renderWithIntl(
        <>
            <TwoFactorCard enabled />
            <Toaster theme="light" />
        </>,
    );
    await user.click(screen.getByRole("button", { name: "New backup codes" }));
    await user.type(await screen.findByLabelText("Current password"), "secret-password");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    return screen.findByRole("dialog", { name: "Backup codes" });
}

describe("one-time secret dialogs (SE-03)", () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it.each([
        ["API key", openApiKeySecret],
        ["webhook secret", openWebhookSecret],
        ["backup codes", openBackupCodesSecret],
    ])("does not close %s on Esc or outside tap; only Done closes it", async (_kind, openSecret) => {
        const user = userEvent.setup();
        const dialog = await openSecret(user);

        // No X close button
        expect(within(dialog).queryByRole("button", { name: "Close" })).not.toBeInTheDocument();

        // Esc keeps the secret open
        await user.keyboard("{Escape}");
        expect(screen.getByRole("dialog")).toBeInTheDocument();

        // Outside pointer press keeps the secret open
        const backdrop = document.querySelector('[data-slot="dialog-overlay"]');
        if (backdrop) fireEvent.pointerDown(backdrop);
        await user.click(document.body);
        expect(screen.getByRole("dialog")).toBeInTheDocument();

        // Only Done closes it
        await user.click(within(dialog).getByRole("button", { name: "Done" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });

    it("lets backup codes be downloaded as a text file", async () => {
        const user = userEvent.setup();
        const createObjectURL = vi.fn((_blob: Blob | MediaSource) => "blob:backup-codes");
        const revokeObjectURL = vi.fn();
        vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
        const clicked: { download: string; href: string }[] = [];
        const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
            clicked.push({ download: this.download, href: this.href });
        });

        const dialog = await openBackupCodesSecret(user);
        await user.click(within(dialog).getByRole("button", { name: "Download" }));

        expect(createObjectURL).toHaveBeenCalledTimes(1);
        const blob = createObjectURL.mock.calls[0]![0] as Blob;
        expect(await blob.text()).toContain("code-1111\ncode-2222\ncode-3333\ncode-4444");
        expect(clicked).toEqual([{ download: "advenia-backup-codes.txt", href: "blob:backup-codes" }]);
        expect(revokeObjectURL).not.toHaveBeenCalled();
        await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:backup-codes"), { timeout: 2000 });
        clickSpy.mockRestore();
    });

    it("selects the secret and explains how to copy when clipboard is unavailable (no HTTPS)", async () => {
        const user = userEvent.setup();
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });

        const dialog = await openApiKeySecret(user);
        await user.click(within(dialog).getByRole("button", { name: "Copy" }));

        const input = within(dialog).getByLabelText("Key") as HTMLInputElement;
        expect(input.selectionStart).toBe(0);
        expect(input.selectionEnd).toBe("sk_test_secret_123".length);
        expect(within(dialog).getByText(/copy it with the keyboard or the browser/i)).toBeInTheDocument();
    });

    it("announces a successful copy and returns the button to Copy after a moment", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

        const dialog = await openApiKeySecret(user);
        await user.click(within(dialog).getByRole("button", { name: "Copy" }));

        expect(writeText).toHaveBeenCalledWith("sk_test_secret_123");
        expect(within(dialog).getByRole("button", { name: "Copied" })).toBeInTheDocument();
        expect(within(dialog).getByRole("status")).toHaveTextContent("Copied");

        await act(() => vi.advanceTimersByTimeAsync(2500));
        expect(within(dialog).getByRole("button", { name: "Copy" })).toBeInTheDocument();
    });
});
