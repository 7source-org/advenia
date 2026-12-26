import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WhatsAppDestinations } from "@/features/privacy/schemas";
import { renderWithIntl } from "@test/helpers/render";
import { WhatsAppDestinationsForm } from "./whatsapp-destinations-form";

const chooseWhatsAppDestinationsAction = vi.hoisted(() => vi.fn());
vi.mock("./actions", () => ({ chooseWhatsAppDestinationsAction }));

const form = (destinations: WhatsAppDestinations) => <WhatsAppDestinationsForm token="a-token" name="Ana" destinations={destinations} />;
const box = (name: string) => screen.getByRole("checkbox", { name });
const save = () => userEvent.click(screen.getByRole("button", { name: "Save choice" }));

beforeEach(() => void chooseWhatsAppDestinationsAction.mockReset());
afterEach(() => void toast.dismiss());

it("asks the Guardian to confirm before anything is sent, and keeps the choice", async () => {
    renderWithIntl(form({ minor: false, guardian: false }));
    await userEvent.click(box("My number"));
    await save();

    const confirmation = box("I confirm I am their Guardian");
    await waitFor(() => expect(confirmation).toHaveFocus());
    expect(confirmation).toHaveAccessibleDescription("Confirm you are this minor’s Guardian.");
    expect(box("My number")).toBeChecked();
    expect(chooseWhatsAppDestinationsAction).not.toHaveBeenCalled();
});

it("a page read again changes the numbers nobody touched here and keeps the choice under way", async () => {
    const { rerender } = renderWithIntl(form({ minor: false, guardian: false }));
    await userEvent.click(box("My number"));
    rerender(form({ minor: true, guardian: false }));
    expect(box("Ana’s number")).toBeChecked();
    expect(box("My number")).toBeChecked();

    chooseWhatsAppDestinationsAction.mockResolvedValue({ ok: true, data: { minor: true, guardian: true } });
    await userEvent.click(box("I confirm I am their Guardian"));
    await save();
    expect(chooseWhatsAppDestinationsAction).toHaveBeenCalledExactlyOnceWith("a-token", {
        minor: true,
        guardian: true,
        guardianConfirmed: true,
    });

    // Saved: nothing is under way any more, so the page's word is the last one
    rerender(form({ minor: false, guardian: false }));
    expect(box("Ana’s number")).not.toBeChecked();
    expect(box("My number")).not.toBeChecked();
});
