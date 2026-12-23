import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { toast } from "sonner";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ChurchWhatsAppSettings } from "./church-whatsapp-settings";
import { beginEvolutionPairing, readChurchWhatsAppSettings, saveChurchWhatsAppSettings } from "./whatsapp-actions";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("./whatsapp-actions", () => ({
    beginEvolutionPairing: vi.fn(),
    readChurchWhatsAppSettings: vi.fn(),
    saveChurchWhatsAppSettings: vi.fn(),
}));

type Settings = ComponentProps<typeof ChurchWhatsAppSettings>["initial"];
const opened = "2028-01-01T10:00:00.000Z";
const afterGeneral = "2028-01-01T10:05:00.000Z";
const afterWhatsApp = "2028-01-01T10:06:00.000Z";
const off = {
    provider: "off",
    status: "off",
    choices: ["off", "evolution", "meta"],
    qr: null,
    connectionProblem: null,
    updatedAt: opened,
} satisfies Settings;
const waiting = { ...off, provider: "evolution", status: "awaitingConnection" } satisfies Settings;
const qr = "data:image/png;base64,iVBORw0KGgo=";

const save = vi.mocked(saveChurchWhatsAppSettings);
const pair = vi.mocked(beginEvolutionPairing);
const read = vi.mocked(readChurchWhatsAppSettings);

beforeEach(() => vi.resetAllMocks());

const card = (initial: Settings) => <ChurchWhatsAppSettings churchId="c1" initial={initial} />;

async function choose(user: ReturnType<typeof userEvent.setup>, provider: string) {
    await user.click(screen.getByLabelText("Provider"));
    await user.click(await screen.findByRole("option", { name: provider }));
}

it("saves with the version the page got after another card was saved", async () => {
    save.mockResolvedValue({ ok: true, data: { ...waiting, updatedAt: afterWhatsApp } });
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(card(off));
    await choose(user, "EvolutionAPI");
    rerender(card({ ...off, updatedAt: afterGeneral }));
    expect(screen.getByLabelText("Provider")).toHaveTextContent("EvolutionAPI");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(save).toHaveBeenCalledExactlyOnceWith("c1", { provider: "evolution" }, afterGeneral);
});

it("saves with its own newer version while the page still has the older one", async () => {
    save.mockResolvedValueOnce({ ok: true, data: { ...off, provider: "meta", status: "connected", updatedAt: afterWhatsApp } });
    save.mockResolvedValueOnce({ ok: true, data: off });
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(card(off));
    await choose(user, "Meta Cloud API");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
    rerender(card({ ...off, updatedAt: afterGeneral }));
    await choose(user, "Off");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(save).toHaveBeenLastCalledWith("c1", { provider: "off" }, afterWhatsApp);
});

it("keeps a pairing in progress when another card is saved, and renews its code with the new version", async () => {
    read.mockResolvedValue({ ok: true, data: { ...waiting, qr } });
    pair.mockResolvedValue({ ok: true, data: { ...waiting, qr, updatedAt: afterGeneral } });
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(card(waiting));
    await screen.findByRole("img", { name: /QR code/ });
    rerender(card({ ...waiting, updatedAt: afterGeneral }));
    expect(screen.getByRole("img", { name: /QR code/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Refresh QR code" }));
    expect(pair).toHaveBeenCalledExactlyOnceWith("c1", afterGeneral);
});

it("shows a provider someone else chose when nothing was being changed here", async () => {
    const { rerender } = renderWithIntl(card(off));
    rerender(card({ ...off, provider: "meta", status: "connected", updatedAt: afterGeneral }));
    expect(screen.getByLabelText("Provider")).toHaveTextContent("Meta");
    expect(screen.getByRole("status")).toHaveTextContent("Connected");
});

it("does not save over a provider someone else chose while this one was being changed", async () => {
    save.mockResolvedValue({ ok: false, error: "Changed by someone else" });
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(card(off));
    await choose(user, "EvolutionAPI");
    rerender(card({ ...off, provider: "meta", status: "connected", updatedAt: afterGeneral }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(save).toHaveBeenCalledExactlyOnceWith("c1", { provider: "evolution" }, opened);
    expect(screen.getByLabelText("Provider")).toHaveTextContent("EvolutionAPI");
});
