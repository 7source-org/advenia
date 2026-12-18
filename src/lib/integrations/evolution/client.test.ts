import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestOutbound } from "@/lib/webhooks/http";
import {
    evolutionAudio,
    configureEvolutionDeliveryWebhook,
    connectEvolutionInstance,
    createEvolutionInstance,
    evolutionConnectionState,
    evolutionGroupParticipants,
    evolutionOwner,
    listEvolutionConnectedInstances,
    listEvolutionGroups,
    sendEvolutionText,
} from "./client";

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

describe("EvolutionAPI delivery boundary", () => {
    it("registers the delivery callback with its scoped header, without retrying a failure", async () => {
        provider.mockResolvedValueOnce(reply(201, {}));
        await configureEvolutionDeliveryWebhook(credential, name, "https://advenia.example.com/api/v1/webhooks/evolution", "scoped");
        const [url, options] = provider.mock.calls[0]!;
        expect(url.pathname).toBe(`/webhook/set/${name}`);
        expect(JSON.parse(options.body!)).toEqual({
            webhook: expect.objectContaining({
                url: "https://advenia.example.com/api/v1/webhooks/evolution",
                headers: { "x-advenia-evolution-token": "scoped" },
                events: ["SEND_MESSAGE", "MESSAGES_UPSERT", "MESSAGES_UPDATE", "CONNECTION_UPDATE"],
            }),
        });
        provider.mockResolvedValueOnce(reply(503, {}));
        await expect(configureEvolutionDeliveryWebhook(credential, name, "https://a.example", "t")).rejects.toMatchObject({ status: 502 });
        provider.mockRejectedValueOnce(Error("timeout"));
        await expect(configureEvolutionDeliveryWebhook(credential, name, "https://a.example", "t")).rejects.toMatchObject({ status: 502 });
        expect(provider).toHaveBeenCalledTimes(3);
    });

    it("sends once to the number without its plus sign and reads the provider message identity", async () => {
        provider.mockResolvedValueOnce(reply(201, { key: { id: "message-1", fromMe: true }, instanceId: "instance-1", status: "PENDING" }));
        await expect(sendEvolutionText(credential, name, "+5511987654321", "Hello")).resolves.toEqual({
            status: "accepted",
            messageId: "message-1",
            instanceId: "instance-1",
        });
        expect(JSON.parse(provider.mock.calls[0]![1].body!)).toEqual({ number: "5511987654321", text: "Hello", linkPreview: false });
    });

    it.each([
        ["a timeout", () => provider.mockRejectedValueOnce(Error("timeout")), { status: "unknown" }],
        ["a wrapped downstream error", () => provider.mockResolvedValueOnce(reply(400, {})), { status: "unknown" }],
        ["an unusable success body", () => provider.mockResolvedValueOnce(reply(201, { key: {} })), { status: "unknown" }],
        ["rate limiting", () => provider.mockResolvedValueOnce(reply(429, {})), { status: "rejected", transient: true }],
        ["a missing Instance", () => provider.mockResolvedValueOnce(reply(404, {})), { status: "rejected", transient: false }],
    ])("never replays a send after %s", async (_, respond, outcome) => {
        respond();
        await expect(sendEvolutionText(credential, name, "+5511987654321", "Hello")).resolves.toEqual(outcome);
        expect(provider).toHaveBeenCalledTimes(1);
    });
});

it("reads a private voice message and maps malformed media and timeouts", async () => {
    provider
        .mockResolvedValueOnce(reply(200, { base64: "T2dnUw==" }))
        .mockResolvedValueOnce(reply(200, { base64: "!" }))
        .mockRejectedValueOnce(new Error("timeout"));
    await expect(evolutionAudio(credential, name, "voice")).resolves.toEqual(Buffer.from("OggS"));
    const failure = { code: "EVOLUTION_REQUEST_FAILED", status: 502 };
    await expect(evolutionAudio(credential, name, "voice")).rejects.toMatchObject(failure);
    await expect(evolutionAudio(credential, name, "voice")).rejects.toMatchObject(failure);
});

describe("EvolutionAPI groups", () => {
    it("lists only group identifiers, without participants, and retries a temporary failure", async () => {
        provider
            .mockResolvedValueOnce(reply(503, {}))
            .mockResolvedValueOnce(
                reply(200, [
                    { id: "120363000000000001@g.us", subject: "Sound team", size: 12 },
                    { id: "5511999999999@s.whatsapp.net", subject: "Not a group" },
                    { id: "120363000000000002@g.us" },
                ]),
            );
        await expect(listEvolutionGroups(credential, name)).resolves.toEqual([
            { id: "120363000000000001@g.us", name: "Sound team", size: 12 },
            { id: "120363000000000002@g.us", name: "", size: null },
        ]);
        expect(provider.mock.calls[1]![0].pathname).toBe(`/group/fetchAllGroups/${name}`);
        expect(provider.mock.calls[1]![0].searchParams.get("getParticipants")).toBe("false");
    });

    it("reads a group's participants and the connected number, and rejects an unusable payload", async () => {
        provider.mockResolvedValueOnce(
            reply(200, { participants: [{ id: "123@lid", phoneNumber: "5511988887777@s.whatsapp.net" }, { id: "5511@s.whatsapp.net" }] }),
        );
        await expect(evolutionGroupParticipants(credential, name, "1203@g.us")).resolves.toEqual([
            { id: "123@lid", phoneNumber: "5511988887777@s.whatsapp.net" },
            { id: "5511@s.whatsapp.net", phoneNumber: null },
        ]);
        expect(provider.mock.calls[0]![0].searchParams.get("groupJid")).toBe("1203@g.us");
        provider.mockResolvedValueOnce(reply(200, [{ name, connectionStatus: "open", ownerJid: "5511900000000@s.whatsapp.net" }]));
        await expect(evolutionOwner(credential, name)).resolves.toBe("5511900000000@s.whatsapp.net");
        provider.mockResolvedValue(reply(200, { participants: "none" }));
        await expect(evolutionGroupParticipants(credential, name, "1203@g.us")).rejects.toMatchObject({ code: "EVOLUTION_REQUEST_FAILED" });
    });

    it("sends to a group by its identifier", async () => {
        provider.mockResolvedValueOnce(reply(201, { key: { id: "out", fromMe: true }, instanceId: "i" }));
        await expect(sendEvolutionText(credential, name, "1203@g.us", "Hello")).resolves.toMatchObject({ status: "accepted" });
        expect(JSON.parse(provider.mock.calls[0]![1].body!)).toMatchObject({ number: "1203@g.us" });
    });
});
