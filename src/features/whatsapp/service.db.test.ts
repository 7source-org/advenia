import { administeredChurch, instanceAdministrator } from "@test/db/factories";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    connectEvolutionInstance,
    createEvolutionInstance,
    evolutionConnectionState,
    listEvolutionConnectedInstances,
} from "@/lib/integrations/evolution/client";
import { listChurches, resolveChurchContext } from "@/features/churches/service";
import { getInstance } from "@/features/instance/service";
import {
    getChurchWhatsAppSettings,
    startEvolutionPairing,
    getEvolutionSettings,
    updateChurchWhatsAppSettings,
    updateEvolutionSettings,
} from "./service";

vi.mock("@/lib/integrations/evolution/client", () => ({
    connectEvolutionInstance: vi.fn(),
    createEvolutionInstance: vi.fn(),
    evolutionConnectionState: vi.fn(),
    listEvolutionConnectedInstances: vi.fn(),
}));

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(evolutionConnectionState).mockResolvedValue(null);
    vi.mocked(listEvolutionConnectedInstances).mockResolvedValue(new Set());
});

describe("WhatsApp provider settings", () => {
    it("keeps a Church off until selected and preserves the selection when EvolutionAPI is suspended", async () => {
        const { actor } = await instanceAdministrator();
        const { context } = await administeredChurch();
        expect(await getChurchWhatsAppSettings(context)).toMatchObject({
            provider: "off",
            status: "off",
            choices: ["off"],
        });

        const initial = await getEvolutionSettings(actor);
        const enabled = await updateEvolutionSettings(
            actor,
            { enabled: true, serverUrl: "https://whatsapp.example.com", apiKey: "sample-key" },
            initial.updatedAt,
        );
        expect(enabled).toMatchObject({ enabled: true, hasApiKey: true });
        expect(enabled).not.toHaveProperty("apiKey");
        expect(await getInstance()).not.toHaveProperty("whatsapp");
        await expect(updateEvolutionSettings(actor, { enabled: false }, initial.updatedAt)).rejects.toMatchObject({
            code: "STALE_RESOURCE",
        });
        await expect(updateEvolutionSettings(context.actor, { apiKey: "new-key" })).rejects.toMatchObject({ status: 403 });

        await expect(updateChurchWhatsAppSettings(context, { provider: "evolution" })).resolves.toMatchObject({
            provider: "evolution",
            status: "awaitingConnection",
        });
        await updateEvolutionSettings(actor, { enabled: false }, enabled.updatedAt);
        expect(await getChurchWhatsAppSettings(context)).toMatchObject({
            provider: "evolution",
            status: "unavailable",
            choices: ["off"],
        });
        await updateEvolutionSettings(actor, { enabled: true });
        expect(await getChurchWhatsAppSettings(context)).toMatchObject({ status: "awaitingConnection" });
    });
});

it("pairs the authorized Church and exposes its status to Instance administrators", async () => {
    const { actor } = await instanceAdministrator();
    const { context } = await administeredChurch();
    const other = await administeredChurch();
    const { id } = context.church;
    const qr = "data:image/png;base64,cGFpcg==";
    await updateEvolutionSettings(actor, { enabled: true, serverUrl: "https://whatsapp.example.com", apiKey: "sample-key" });
    const initial = await getChurchWhatsAppSettings(context);
    const selected = await updateChurchWhatsAppSettings(context, { provider: "evolution" }, initial.updatedAt);
    await expect(updateChurchWhatsAppSettings(context, { provider: "off" }, initial.updatedAt)).rejects.toMatchObject({
        code: "STALE_RESOURCE",
    });
    await expect(resolveChurchContext(other.context.actor, { id }).then((context) => startEvolutionPairing(context))).rejects.toMatchObject(
        { status: 404 },
    );
    await expect(startEvolutionPairing(await resolveChurchContext(actor, { id }))).rejects.toMatchObject({ status: 403 });
    expect(createEvolutionInstance).not.toHaveBeenCalled();

    vi.mocked(createEvolutionInstance).mockResolvedValue(qr);
    expect(await startEvolutionPairing(context, selected.updatedAt)).toMatchObject({ status: "awaitingConnection", qr });
    expect(createEvolutionInstance).toHaveBeenCalledWith(
        { serverUrl: "https://whatsapp.example.com", apiKey: "sample-key" },
        `advenia-${id}`,
    );
    vi.mocked(evolutionConnectionState).mockResolvedValue("open");
    expect(await getChurchWhatsAppSettings(context)).toMatchObject({ status: "connected", qr: null, updatedAt: selected.updatedAt });
    vi.mocked(listEvolutionConnectedInstances).mockResolvedValue(new Set([`advenia-${id}`]));
    const query = { page: 1, pageSize: 20, sort: "name:asc" } as const;
    const list = await listChurches(actor, query);
    expect(list.data).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ id, whatsApp: { provider: "evolution", status: "connected" } }),
            expect.objectContaining({ id: other.context.church.id, whatsApp: { provider: "off", status: "off" } }),
        ]),
    );
    await updateEvolutionSettings(actor, { enabled: false });
    expect(await getChurchWhatsAppSettings(context)).toMatchObject({ status: "unavailable", qr: null });
    await updateEvolutionSettings(actor, { enabled: true });
    vi.mocked(listEvolutionConnectedInstances).mockResolvedValue(new Set());
    expect((await listChurches(actor, query)).data.find((church) => church.id === id)?.whatsApp).toEqual({
        provider: "evolution",
        status: "awaitingConnection",
    });
    vi.mocked(evolutionConnectionState).mockResolvedValue("close");
    expect(await getChurchWhatsAppSettings(context)).toMatchObject({
        status: "awaitingConnection",
        connectionProblem: "disconnected",
    });
    vi.mocked(connectEvolutionInstance).mockResolvedValue(qr);
    await expect(startEvolutionPairing(context)).resolves.toMatchObject({ qr });
    expect(createEvolutionInstance).toHaveBeenCalledTimes(1);
    await updateChurchWhatsAppSettings(context, { provider: "off" });
    expect(await getChurchWhatsAppSettings(context)).toMatchObject({ status: "off", qr: null });
});
