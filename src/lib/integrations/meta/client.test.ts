import { beforeEach, describe, expect, it, vi } from "vitest";
import { openOutbound, requestOutbound } from "@/lib/webhooks/http";
import { metaAudio, createMetaTemplate, editMetaTemplate, findMetaTemplate, metaSenderNumber } from "./client";
import { metaTemplateChanges, metaWebhookSchema } from "./schemas";

vi.mock("@/lib/logger", () => ({ getLogger: async () => ({ info: vi.fn() }) }));
vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), openOutbound: vi.fn(), requestOutbound: vi.fn() }));

const provider = vi.mocked(requestOutbound);
const reply = (status: number, payload: unknown) => ({ status, body: JSON.stringify(payload) });
const account = { accessToken: "fixture", businessAccountId: "100" };
const sender = { accessToken: "fixture", phoneNumberId: "200" };

beforeEach(() => provider.mockReset());

describe("Meta Cloud API boundary", () => {
    it("checks the sender once more after a temporary failure and maps rejected credentials", async () => {
        provider
            .mockResolvedValueOnce(reply(503, {}))
            .mockResolvedValueOnce(reply(200, { id: "200", display_phone_number: "+1 555 0100" }));
        await expect(metaSenderNumber(sender)).resolves.toBe("+1 555 0100");
        expect(provider).toHaveBeenCalledTimes(2);
        expect(provider.mock.calls[0][1].headers.authorization).toBe("Bearer fixture");
        provider.mockResolvedValueOnce(reply(401, { error: { message: "Invalid OAuth access token" } }));
        await expect(metaSenderNumber(sender)).rejects.toMatchObject({ code: "META_CREDENTIALS_REJECTED", status: 400 });
        provider.mockResolvedValueOnce(reply(200, { id: "999" }));
        await expect(metaSenderNumber(sender)).rejects.toMatchObject({ code: "META_REQUEST_FAILED", status: 502 });
    });

    it("finds a template by exact name and language and validates the listing", async () => {
        provider.mockResolvedValueOnce(
            reply(200, {
                data: [
                    { id: "1", name: "advenia_reminder", language: "en", status: "APPROVED", category: "UTILITY" },
                    { id: 2, name: "advenia_reminder", language: "es", status: "PENDING", category: "UTILITY" },
                ],
            }),
        );
        await expect(findMetaTemplate(account, "advenia_reminder", "es")).resolves.toMatchObject({ id: "2", status: "PENDING" });
        expect(provider.mock.calls[0][0].searchParams.get("name")).toBe("advenia_reminder");
        provider.mockResolvedValueOnce(reply(200, { data: [{ id: "x" }] }));
        await expect(findMetaTemplate(account, "advenia_reminder", "en")).rejects.toMatchObject({ code: "META_REQUEST_FAILED" });
    });

    it("never repeats a template creation and reports unusable answers", async () => {
        provider.mockRejectedValueOnce(new Error("socket hang up"));
        await expect(createMetaTemplate(account, { name: "advenia_reminder", language: "en", components: [] })).rejects.toMatchObject({
            code: "META_REQUEST_FAILED",
        });
        expect(provider).toHaveBeenCalledTimes(1);
        provider.mockResolvedValueOnce(reply(200, { id: "3", status: "PENDING", category: "UTILITY" }));
        await expect(createMetaTemplate(account, { name: "advenia_reminder", language: "en", components: [] })).resolves.toEqual({
            id: "3",
            status: "PENDING",
            category: "UTILITY",
        });
        expect(JSON.parse(provider.mock.calls[1][1].body!)).toMatchObject({ category: "UTILITY", parameter_format: "NAMED" });
        provider.mockResolvedValueOnce(reply(403, {}));
        await expect(editMetaTemplate(account, "3", [])).rejects.toMatchObject({ code: "META_CREDENTIALS_REJECTED" });
    });

    it("keeps only template lifecycle changes from a webhook delivery", () => {
        const delivery = metaWebhookSchema.parse({
            object: "whatsapp_business_account",
            entry: [
                {
                    id: "100",
                    time: 1_800_000_000,
                    changes: [
                        { field: "messages", value: { statuses: [] } },
                        {
                            field: "message_template_status_update",
                            value: {
                                event: "APPROVED",
                                message_template_id: 7,
                                message_template_name: "n",
                                message_template_language: "en",
                            },
                        },
                        { field: "template_category_update", value: { message_template_id: "x" } },
                    ],
                },
            ],
        });
        expect(metaTemplateChanges(delivery.entry[0].changes)).toEqual([
            {
                field: "message_template_status_update",
                value: { event: "APPROVED", message_template_id: "7", message_template_name: "n", message_template_language: "en" },
            },
        ]);
    });
});

it("backs off only on an explicit send refusal and never forwards credentials to a foreign media origin", async () => {
    const { sendMetaText, metaAudio } = await import("./client");
    for (const [status, code] of [
        [400, 131056],
        [429, 4],
    ] as const) {
        provider.mockResolvedValueOnce(reply(status, { error: { code } }));
        expect(await sendMetaText(sender, "+254712345678", "hello")).toEqual({ status: "rejected", transient: true });
    }
    provider.mockResolvedValueOnce(reply(200, { url: "https://attacker.example/voice", file_size: 10, duration: 1 }));
    await expect(metaAudio(sender, "1")).rejects.toMatchObject({ code: "META_REQUEST_FAILED" });
    expect(provider).toHaveBeenCalledTimes(3);
});

it("rejects invalid media metadata, untrusted hosts and failed downloads", async () => {
    const failure = { code: "META_REQUEST_FAILED", status: 502 };
    provider.mockResolvedValueOnce(reply(200, {})).mockResolvedValueOnce(reply(200, { file_size: 10, url: "https://example.org/voice" }));
    await expect(metaAudio(sender, "123")).rejects.toMatchObject(failure);
    await expect(metaAudio(sender, "123")).rejects.toMatchObject(failure);
    expect(openOutbound).not.toHaveBeenCalled();
    provider.mockResolvedValueOnce(reply(200, { file_size: 10, url: "https://lookaside.fbsbx.com/voice" }));
    vi.mocked(openOutbound).mockRejectedValueOnce(new Error("timeout"));
    const media = await metaAudio(sender, "123");
    await expect(media.download(10)).rejects.toMatchObject(failure);
});
