import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PrivateReads } from "@/hooks/use-private-read";
import { renderWithIntl } from "@test/helpers/render";
import { ChurchWhatsAppSettings } from "./church-whatsapp-settings";
import { beginEvolutionPairing, saveChurchWhatsAppSettings } from "./whatsapp-actions";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("./whatsapp-actions", () => ({
    beginEvolutionPairing: vi.fn(),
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
const json = (body: object, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
    vi.unstubAllGlobals();
});

const card = (initial: Settings, active?: boolean) => (
    <PrivateReads userId="u1">
        <ChurchWhatsAppSettings churchId="c1" initial={initial} active={active} />
    </PrivateReads>
);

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
    vi.mocked(fetch).mockResolvedValue(json({ ...waiting, qr }));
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

it("reads nothing while its tab is hidden, reads when first shown, and shows failures only inside the tab", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(json({ error: { code: "EVOLUTION_REQUEST_FAILED", message: "Failed" } }, 502));
    const { rerender } = renderWithIntl(card(waiting, false));
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(fetchMock).not.toHaveBeenCalled();

    rerender(card(waiting, true));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/v1/churches/c1/whatsapp-settings", expect.anything()));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
});

it("does not replace a provider being chosen when a read arrives, and does not read again on window focus", async () => {
    const fetchMock = vi.mocked(fetch);
    let resolveRead!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (resolveRead = resolve)));
    const user = userEvent.setup();
    renderWithIntl(card(waiting, true));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await choose(user, "Meta Cloud API");
    await act(async () => {
        resolveRead(json({ ...waiting, qr }));
    });
    await screen.findByRole("img", { name: /QR code/ });
    expect(screen.getByLabelText("Provider")).toHaveTextContent("Meta Cloud API");

    await act(async () => {
        fireEvent(window, new Event("focus"));
        await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("has an enabled Save button in a form, saves on Enter, and confirms without sending when unchanged", async () => {
    save.mockResolvedValue({ ok: true, data: { ...off, provider: "meta", status: "connected", updatedAt: afterWhatsApp } });
    const user = userEvent.setup();
    renderWithIntl(card(off, true));

    const button = screen.getByRole("button", { name: "Save changes" });
    expect(button).toBeEnabled();
    await user.click(button);
    expect(save).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("No changes to save");

    await choose(user, "Meta Cloud API");
    fireEvent.submit(button.closest("form")!);
    await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith("c1", { provider: "meta" }, opened));
});

it("offers to load the current version on a 412 conflict and asks before discarding", async () => {
    save.mockResolvedValue({ ok: false, code: "STALE_RESOURCE", error: "Changed by someone else" });
    const user = userEvent.setup();
    const updated = { ...off, provider: "meta", status: "connected", updatedAt: afterGeneral } satisfies Settings;
    const { rerender } = renderWithIntl(card(off, true));
    refresh.mockImplementation(() => rerender(card(updated, true)));

    await choose(user, "EvolutionAPI");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("What you wrote is still here");
    expect(screen.getByLabelText("Provider")).toHaveTextContent("EvolutionAPI");

    await user.click(screen.getByRole("button", { name: "Load the current version" }));
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText("Provider")).toHaveTextContent("EvolutionAPI");

    await user.click(screen.getByRole("button", { name: "Load the current version" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.getByLabelText("Provider")).toHaveTextContent("Meta Cloud API"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps the pairing button focusable and marks it busy while pairing is pending", async () => {
    vi.mocked(fetch).mockResolvedValue(json(waiting));
    let resolvePair!: (result: Awaited<ReturnType<typeof beginEvolutionPairing>>) => void;
    pair.mockImplementationOnce(() => new Promise((resolve) => (resolvePair = resolve)));
    const user = userEvent.setup();
    renderWithIntl(card(waiting, true));

    const connect = screen.getByRole("button", { name: "Connect WhatsApp" });
    await user.click(connect);

    expect(connect).toHaveAttribute("aria-busy", "true");
    expect(connect).toHaveAttribute("aria-disabled", "true");
    expect(connect).not.toBeDisabled();

    // Second click while pending is ignored
    await user.click(connect);
    expect(pair).toHaveBeenCalledTimes(1);

    resolvePair({ ok: true, data: { ...waiting, qr, updatedAt: afterWhatsApp } });
    expect(await screen.findByRole("img", { name: /QR code/ })).toBeInTheDocument();
});
