import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { TwoFactorForm } from "./two-factor-form";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace, refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams("callbackUrl=/users"),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

/** Better Auth's own client reads the answer: only the network is replaced, before the client is created and keeps it. */
const network = vi.hoisted(() => {
    const fetch = vi.fn<() => Promise<Response>>();
    vi.stubGlobal("fetch", fetch);
    return fetch;
});
const answer = (status: number, body: object) =>
    network.mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

async function sendBackupCode() {
    renderWithIntl(<TwoFactorForm />);
    await userEvent.click(screen.getByRole("button", { name: "Use a backup code instead" }));
    await userEvent.type(screen.getByLabelText("Backup code"), "aaaaa-bbbbb");
    await userEvent.click(screen.getByRole("button", { name: "Verify" }));
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
}

describe("TwoFactorForm", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });
    afterAll(() => {
        vi.unstubAllGlobals();
    });

    it("keeps the person on the page after a wrong backup code, with what they typed", async () => {
        answer(401, { code: "INVALID_BACKUP_CODE", message: "Invalid backup code" });
        await sendBackupCode();

        expect(toast.error).toHaveBeenCalledWith("This backup code is wrong or was already used. Try another one.");
        expect(replace).not.toHaveBeenCalled();
        expect(screen.getByLabelText("Backup code")).toHaveValue("aaaaa-bbbbb");
    });

    it("does not end the sign-in for a 401 that is not about the challenge", async () => {
        answer(401, { code: "SOMETHING_ELSE", message: "Unauthorized" });
        await sendBackupCode();

        expect(replace).not.toHaveBeenCalled();
    });

    it("says that there is no connection and stops verifying, with the code kept", async () => {
        network.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await sendBackupCode();

        expect(toast.error).toHaveBeenCalledWith("No connection. Try again.");
        expect(await screen.findByRole("button", { name: "Verify" })).toBeEnabled();
        expect(screen.getByLabelText("Backup code")).toHaveValue("aaaaa-bbbbb");
        expect(replace).not.toHaveBeenCalled();
    });

    it("ends the sign-in when the challenge expired", async () => {
        answer(401, { code: "INVALID_TWO_FACTOR_COOKIE", message: "Invalid two factor cookie" });
        await sendBackupCode();

        expect(toast.error).toHaveBeenCalledWith("The sign-in expired. Sign in again.");
        expect(replace).toHaveBeenCalledWith("/sign-in");
    });

    it("ends the sign-in after too many wrong codes, and says so", async () => {
        answer(400, { code: "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE", message: "Too many attempts. Please request a new code." });
        await sendBackupCode();

        expect(toast.error).toHaveBeenCalledWith("Too many wrong codes. Sign in again.");
        expect(replace).toHaveBeenCalledWith("/sign-in");
    });

    it("keeps the challenge while the account is locked: waiting is enough", async () => {
        answer(429, { code: "ACCOUNT_TEMPORARILY_LOCKED", message: "Too many failed verification attempts." });
        await sendBackupCode();

        expect(toast.error).toHaveBeenCalledWith("Too many wrong codes. Wait a few minutes and try again.");
        expect(replace).not.toHaveBeenCalled();
    });
});
