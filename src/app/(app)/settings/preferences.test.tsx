import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { savePreferencesAction } from "./actions";
import { NotificationChannelsForm } from "./notification-channels-form";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({ savePreferencesAction: vi.fn() }));

const save = vi.mocked(savePreferencesAction);
beforeEach(() => void save.mockReset());
const channel = (name: RegExp) => screen.getByRole("checkbox", { name });

it("keeps the channel being changed and shows the one changed on another device", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(<NotificationChannelsForm preferences={{ receiveEmail: true, receiveWhatsApp: false }} />);
    await user.click(channel(/e-mail/i));
    rerender(<NotificationChannelsForm preferences={{ receiveEmail: true, receiveWhatsApp: true }} />);
    expect(channel(/e-mail/i)).not.toBeChecked();
    expect(channel(/whatsapp/i)).toBeChecked();

    save.mockResolvedValue({ ok: true, data: { receiveEmail: false, receiveWhatsApp: true } } as Awaited<ReturnType<typeof save>>);
    const button = screen.getByRole("button", { name: "Save changes" });
    await user.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    expect(save).toHaveBeenCalledExactlyOnceWith({ receiveEmail: false });
});
