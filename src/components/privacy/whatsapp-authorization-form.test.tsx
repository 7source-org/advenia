import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { WhatsAppAuthorization } from "@/features/privacy/schemas";
import { renderWithIntl } from "@test/helpers/render";
import { WhatsAppAuthorizationForm } from "./whatsapp-authorization-form";

const number = { recipient: "person", numberEnding: "4455", authorized: false, authorizedAt: null, grantedBy: null } as const;
const notAuthorized: WhatsAppAuthorization = { required: true, destinations: [number] };
const authorizedOn = (authorizedAt: string): WhatsAppAuthorization => ({
    required: true,
    destinations: [{ ...number, authorized: true, authorizedAt, grantedBy: "guardian" }],
});
const save = vi.fn();
const form = (authorization: WhatsAppAuthorization, minor = false) => (
    <WhatsAppAuthorizationForm church="Central" name="Ana" minor={minor} authorization={authorization} save={save} />
);
const authorize = () => userEvent.click(screen.getByRole("button", { name: /^Authorize/ }));

beforeEach(() => void save.mockReset());
afterEach(() => void toast.dismiss());

it("shows what the page read again, after an answer given here too", async () => {
    save.mockResolvedValue({ ok: true, data: authorizedOn("2026-03-01T12:00:00Z") });
    const { rerender } = renderWithIntl(form(notAuthorized));
    await authorize();
    expect(await screen.findByText("Authorized on March 1, 2026")).toBeInTheDocument();

    rerender(form({ required: true, destinations: [{ ...number, numberEnding: "7788" }] }));
    expect(screen.getByText("Not authorized")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /^Authorize.*ending in 7788$/ })).toBeInTheDocument();
});

it("asks a Guardian to confirm before anything is sent: the box says so and takes the focus", async () => {
    save.mockResolvedValue({ ok: true, data: authorizedOn("2026-03-01T12:00:00Z") });
    renderWithIntl(form(notAuthorized, true));
    await authorize();

    const box = screen.getByRole("checkbox", { name: "I confirm I am their Guardian" });
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toBeInvalid();
    expect(box).toHaveAccessibleDescription("Confirm you are this minor’s Guardian.");
    expect(save).not.toHaveBeenCalled();

    await userEvent.click(box);
    expect(box).toBeValid();
    await authorize();
    expect(save).toHaveBeenCalledExactlyOnceWith({ recipient: "person", authorized: true, guardianConfirmed: true });
});
