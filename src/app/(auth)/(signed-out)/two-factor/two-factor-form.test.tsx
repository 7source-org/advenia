import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { TwoFactorForm } from "./two-factor-form";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace, refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams("callbackUrl=/users"),
}));

/** Better Auth's own client reads the answer: only the network is replaced, before the client is created and keeps it. */
const network = vi.hoisted(() => {
    const fetch = vi.fn<(...args: unknown[]) => Promise<Response>>();
    vi.stubGlobal("fetch", fetch);
    return fetch;
});
const answer = (status: number, body: object, headers: Record<string, string> = {}) =>
    network.mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } }));
const sentCodes = () => network.mock.calls.map(([, options]) => (JSON.parse((options as { body: string }).body) as { code: string }).code);

async function sendBackupCode() {
    renderWithIntl(<TwoFactorForm />);
    await userEvent.click(screen.getByRole("button", { name: "Use a backup code instead" }));
    await userEvent.type(screen.getByLabelText("Backup code"), "aaaaa-bbbbb");
    await userEvent.click(screen.getByRole("button", { name: "Verify" }));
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

        expect(await screen.findByRole("alert")).toHaveTextContent("This backup code is wrong or was already used. Try another one.");
        expect(replace).not.toHaveBeenCalled();
        const field = screen.getByLabelText("Backup code");
        expect(field).toHaveValue("aaaaa-bbbbb");
        expect(field).toHaveFocus();
        expect(field).toHaveAccessibleDescription("This backup code is wrong or was already used. Try another one.");
    });

    it("does not end the sign-in for a 401 that is not about the challenge", async () => {
        answer(401, { code: "SOMETHING_ELSE", message: "Unauthorized" });
        await sendBackupCode();

        expect(await screen.findByRole("alert")).toHaveTextContent("Internal error, please try again later");
        expect(replace).not.toHaveBeenCalled();
    });

    it("says that there is no connection and stops verifying, with the code kept", async () => {
        network.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await sendBackupCode();

        expect(await screen.findByRole("alert")).toHaveTextContent("No connection. Try again.");
        expect(await screen.findByRole("button", { name: "Verify" })).toBeEnabled();
        expect(screen.getByLabelText("Backup code")).toHaveValue("aaaaa-bbbbb");
        expect(replace).not.toHaveBeenCalled();
    });

    it("ends the sign-in when the challenge expired", async () => {
        answer(401, { code: "INVALID_TWO_FACTOR_COOKIE", message: "Invalid two factor cookie" });
        await sendBackupCode();

        await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/sign-in?callbackUrl=%2Fusers&error=INVALID_TWO_FACTOR_COOKIE"));
    });

    it("ends the sign-in after too many wrong codes, and says so", async () => {
        answer(400, { code: "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE", message: "Too many attempts. Please request a new code." });
        await sendBackupCode();

        await vi.waitFor(() =>
            expect(replace).toHaveBeenCalledWith("/sign-in?callbackUrl=%2Fusers&error=TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"),
        );
    });

    it("keeps the challenge while the account is locked: waiting is enough", async () => {
        answer(429, { code: "ACCOUNT_TEMPORARILY_LOCKED", message: "Too many failed verification attempts." });
        await sendBackupCode();

        expect(await screen.findByRole("alert")).toHaveTextContent("Too many wrong codes. Wait 15 minutes and try again.");
        expect(replace).not.toHaveBeenCalled();
    });

    it("says how long to wait after too many codes in a few seconds", async () => {
        answer(429, { message: "Too many requests." }, { "x-retry-after": "9" });
        await sendBackupCode();

        expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts. Try again in 9 seconds.");
    });

    it("takes the app's code as the app shows it, in groups", async () => {
        answer(401, { code: "INVALID_CODE" });
        renderWithIntl(<TwoFactorForm />);
        await userEvent.type(screen.getByLabelText("Authentication code"), " 123 456 ");
        await userEvent.click(screen.getByRole("button", { name: "Verify" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("Invalid code. Check the time of your phone and try again.");
        expect(sentCodes()).toEqual(["123456"]);
    });

    it("asks for the code when it is missing, on the field", async () => {
        renderWithIntl(<TwoFactorForm />);
        await userEvent.click(screen.getByRole("button", { name: "Verify" }));

        expect(screen.getByLabelText("Authentication code")).toHaveAccessibleDescription("Enter the code");
        expect(screen.getByLabelText("Authentication code")).toHaveFocus();
        expect(network).not.toHaveBeenCalled();
    });

    it("moves to the field when the kind of code changes, and leaves a backup code as it is typed", async () => {
        renderWithIntl(<TwoFactorForm />);
        expect(screen.getByLabelText("Authentication code")).toHaveAttribute("autocomplete", "one-time-code");

        await userEvent.click(screen.getByRole("button", { name: "Use a backup code instead" }));
        const backup = screen.getByLabelText("Backup code");
        expect(backup).toHaveFocus();
        expect(backup).toHaveAttribute("autocapitalize", "none");
        expect(backup).toHaveAttribute("autocorrect", "off");
        expect(backup).toHaveAttribute("spellcheck", "false");
        expect(backup).toHaveAttribute("autocomplete", "off");

        await userEvent.click(screen.getByRole("button", { name: "Use the authenticator app instead" }));
        expect(screen.getByLabelText("Authentication code")).toHaveFocus();
    });

    it("goes back to signing in with the destination", () => {
        renderWithIntl(<TwoFactorForm />);
        expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/sign-in?callbackUrl=%2Fusers");
    });
});
