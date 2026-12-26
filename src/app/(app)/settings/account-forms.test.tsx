import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster } from "sonner";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ChangePasswordForm } from "./change-password-form";
import { TwoFactorCard } from "./two-factor-card";

const refresh = vi.fn();
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh }) }));

/** Better Auth's own client reads the answer: only the network is replaced, before the client is created and keeps it. */
const network = vi.hoisted(() => {
    const fetch = vi.fn<() => Promise<Response>>();
    vi.stubGlobal("fetch", fetch);
    return fetch;
});
const answer = (status: number, body: object) =>
    network.mockResolvedValueOnce(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

beforeEach(() => {
    network.mockReset();
    refresh.mockReset();
});
afterAll(() => vi.unstubAllGlobals());

const labels = {
    en: {
        current: "Current password",
        next: "New password",
        again: "Confirm new password",
        change: "Change password",
        code: "Code from the app",
    },
    "pt-BR": { current: "Senha atual", next: "Nova senha", again: "Confirme a nova senha", change: "Trocar senha", code: "Código do app" },
    "es-419": {
        current: "Contraseña actual",
        next: "Nueva contraseña",
        again: "Confirma la nueva contraseña",
        change: "Cambiar contraseña",
        code: "Código de la app",
    },
};

async function changePassword(locale: keyof typeof labels, current: string, next: string) {
    const label = labels[locale];
    renderWithIntl(
        <>
            <ChangePasswordForm />
            <Toaster />
        </>,
        locale,
    );
    await userEvent.type(screen.getByLabelText(label.current), current);
    await userEvent.type(screen.getByLabelText(label.next), next);
    await userEvent.type(screen.getByLabelText(label.again), next);
    await userEvent.click(screen.getByRole("button", { name: label.change }));
}

describe("changing the password", () => {
    it.each([
        ["en", "The current password is incorrect"],
        ["pt-BR", "A senha atual está incorreta"],
        ["es-419", "La contraseña actual es incorrecta"],
    ] as const)("says beside the field that the current password is wrong (%s)", async (locale, text) => {
        answer(400, { code: "INVALID_PASSWORD", message: "Invalid password" });
        await changePassword(locale, "wrong-password", "another-password");

        const field = screen.getByLabelText(labels[locale].current);
        await waitFor(() => expect(field).toHaveFocus());
        expect(field).toHaveAccessibleDescription(text);
    });

    it.each([
        ["en", "Choose a password different from the current one"],
        ["pt-BR", "Escolha uma senha diferente da atual"],
        ["es-419", "Elige una contraseña distinta de la actual"],
    ] as const)("refuses the same password again (%s)", async (locale, text) => {
        await changePassword(locale, "same-password", "same-password");

        const field = screen.getByLabelText(labels[locale].next);
        await waitFor(() => expect(field).toHaveFocus());
        expect(field).toHaveAccessibleDescription(text);
        expect(network).not.toHaveBeenCalled();
    });

    it("never shows the English message of a code it does not know", async () => {
        answer(400, { code: "SOMETHING_NEW", message: "Something new happened" });
        await changePassword("pt-BR", "old-password", "another-password");

        expect(await screen.findByRole("alert")).toHaveTextContent("Erro interno, tente novamente mais tarde");
        expect(screen.queryByText(/Something new/)).not.toBeInTheDocument();
    });

    it("offers to sign in again when the session has expired, with what was typed kept", async () => {
        answer(401, { code: "UNAUTHORIZED", message: "Unauthorized" });
        await changePassword("en", "old-password", "another-password");

        expect(await screen.findByRole("link", { name: "Sign in again" })).toBeInTheDocument();
        expect(screen.getByLabelText("Current password")).toHaveValue("old-password");
    });

    it("refreshes the page after a password change so revoked sessions leave the list", async () => {
        answer(200, { token: null, user: { id: "u1" } });
        await changePassword("en", "old-password", "another-password");

        await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    });
});

describe("turning two-factor authentication on", () => {
    const turnOn = { en: "Turn on", "pt-BR": "Ativar", "es-419": "Activar" };
    const proceed = { en: "Continue", "pt-BR": "Continuar", "es-419": "Continuar" };

    async function sendPassword(locale: keyof typeof labels) {
        const user = userEvent.setup();
        renderWithIntl(<TwoFactorCard enabled={false} />, locale);
        await user.click(screen.getByRole("button", { name: turnOn[locale] }));
        await user.type(await screen.findByLabelText(labels[locale].current), "my-password");
        await user.click(screen.getByRole("button", { name: proceed[locale] }));
        return user;
    }

    it("says beside the field that the password is wrong", async () => {
        answer(400, { code: "INVALID_PASSWORD", message: "Invalid password" });
        await sendPassword("en");

        const field = screen.getByLabelText("Current password");
        await waitFor(() => expect(field).toHaveAccessibleDescription("The current password is incorrect"));
        expect(field).toHaveFocus();
    });

    it("does not call any other refusal a wrong password", async () => {
        answer(400, { code: "SOMETHING_NEW", message: "Something new happened" });
        await sendPassword("en");

        expect(await screen.findByRole("alert")).toHaveTextContent("Internal error, please try again later");
    });

    it("draws the QR code once the password is accepted", async () => {
        answer(200, { totpURI: "otpauth://totp/Advenia:a?secret=ABC", backupCodes: ["aaaaa-bbbbb"] });
        await sendPassword("en");
        // The key can be typed by hand meanwhile
        expect(await screen.findByLabelText("Can’t scan? Enter this key")).toHaveValue("ABC");
        expect(await screen.findByLabelText("QR code to set up the authenticator app")).toBeInTheDocument();
    });

    it.each([
        ["en", "Invalid code. Check the time of your phone and try again."],
        ["pt-BR", "Código inválido. Confira a hora do celular e tente de novo."],
        ["es-419", "Código no válido. Revisa la hora de tu teléfono e inténtalo de nuevo."],
    ] as const)("says beside the field that the code is wrong (%s)", async (locale, text) => {
        answer(200, { totpURI: "otpauth://totp/Advenia:a?secret=ABC", backupCodes: ["aaaaa-bbbbb"] });
        answer(401, { code: "INVALID_CODE", message: "Invalid code" });
        const user = await sendPassword(locale);
        await user.type(await screen.findByLabelText(labels[locale].code), "123456{Enter}");

        const field = screen.getByLabelText(labels[locale].code);
        await waitFor(() => expect(field).toHaveAccessibleDescription(expect.stringContaining(text)));
        expect(field).toHaveFocus();
    });

    it("stays usable and can be closed after the connection is lost", async () => {
        network.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        const user = await sendPassword("en");

        expect(await screen.findByRole("alert")).toHaveTextContent("No connection. Try again.");
        expect(screen.getByLabelText("Current password")).toHaveValue("my-password");
        expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
        await user.keyboard("{Escape}");
        await user.click(await screen.findByRole("button", { name: "Discard" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });
});
