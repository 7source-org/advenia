import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestOutbound } from "@/lib/webhooks/http";
import { connectEvolutionInstance, createEvolutionInstance, evolutionConnectionState, listEvolutionConnectedInstances } from "./client";

vi.mock("@/lib/logger", () => ({ getLogger: async () => ({ info: vi.fn() }) }));
vi.mock(import("@/lib/webhooks/http"), async (original) => ({
    ...(await original()),
    requestOutbound: vi.fn(),
}));

const credential = { serverUrl: "https://whatsapp.example.com", apiKey: "fixture" };
const provider = vi.mocked(requestOutbound);
const reply = (status: number, payload: unknown) => ({ status, body: JSON.stringify(payload) });
const name = "advenia-123";

beforeEach(() => provider.mockReset());

describe("EvolutionAPI pairing boundary", () => {
    it("retries a temporarily unavailable state lookup and recognizes an unregistered Instance", async () => {
        provider.mockResolvedValueOnce(reply(503, {})).mockResolvedValueOnce(reply(200, { instance: { instanceName: name } }));
        await expect(evolutionConnectionState(credential, name)).resolves.toBeNull();
        expect(provider).toHaveBeenCalledTimes(2);
    });

    it("accepts a successful creation before the QR is ready and validates provider JSON", async () => {
        provider.mockResolvedValueOnce(reply(201, { instance: { instanceName: name }, qrcode: { count: 0 } }));
        await expect(createEvolutionInstance(credential, name)).resolves.toBeNull();
        provider.mockResolvedValueOnce(reply(200, { base64: "data:image/svg+xml;base64,Zml4dHVyZQ==" }));
        await expect(connectEvolutionInstance(credential, name)).rejects.toMatchObject({ code: "EVOLUTION_REQUEST_FAILED" });
    });

    it("does not retry a failed connection attempt and returns only connected Instance names", async () => {
        provider.mockResolvedValueOnce(reply(503, {}));
        await expect(connectEvolutionInstance(credential, name)).rejects.toMatchObject({ status: 502 });
        expect(provider).toHaveBeenCalledTimes(1);
        provider.mockResolvedValueOnce(
            reply(200, [
                { name, connectionStatus: "open", token: "provider-only" },
                { name: "other", connectionStatus: "close" },
            ]),
        );
        await expect(listEvolutionConnectedInstances(credential)).resolves.toEqual(new Set([name]));
    });
});
