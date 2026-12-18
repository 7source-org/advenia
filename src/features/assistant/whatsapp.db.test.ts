import { createHmac } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { queuedJobs } from "@test/db/factories";
import { assistantInstance, assistantPerson, replies } from "@test/db/assistant";
import { db } from "@/lib/db";
import { requestOutbound } from "@/lib/webhooks/http";
import { invoke, stream } from "@/lib/integrations/ai/client";
import { reconcileMetaWebhook } from "@/features/whatsapp/service";
import { processPrivateMessage } from "./whatsapp";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));
vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), requestOutbound: vi.fn() }));
const phone = "+5511988887777";
const sent: string[] = [];
beforeEach(async () => {
    sent.length = 0;
    await assistantInstance([{ id: "main", context: 65536, checks: ["transcription"] }]);
    vi.clearAllMocks();
    await db.metaSettings.create({
        data: { id: "meta", enabled: true, phoneNumberId: "123", businessAccountId: "456", appSecret: "secret", accessToken: "token" },
    });
    vi.mocked(requestOutbound).mockImplementation(async (_, options) => {
        const body = JSON.parse(options.body!);
        sent.push(body.text?.body ?? body.template.name);
        return { status: 200, body: JSON.stringify({ messages: [{ id: "out" }] }) };
    });
});
async function receive(text: string, id = crypto.randomUUID(), at = Date.now(), queueOnly = false) {
    const body = JSON.stringify({
        object: "whatsapp_business_account",
        entry: [
            {
                id: "456",
                changes: [
                    {
                        field: "messages",
                        value: {
                            metadata: { phone_number_id: "123" },
                            messages: [
                                { id, from: phone.slice(1), timestamp: String(Math.floor(at / 1000)), type: "text", text: { body: text } },
                            ],
                        },
                    },
                ],
            },
        ],
    });
    await reconcileMetaWebhook(body, "sha256=" + createHmac("sha256", "secret").update(body).digest("hex"));
    if (queueOnly) return;
    for (const job of await queuedJobs("assistant.private")) await processPrivateMessage(job);
}
it("answers an unknown number only once across signed webhook and worker redeliveries, without inference", async () => {
    const id = crypto.randomUUID();
    await receive("Hello", id);
    await receive("Hello", id);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/regist|cadastr/i);
    expect(invoke).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
});

async function member() {
    const person = await assistantPerson();
    await db.person.update({ where: { userId: person.actor.userId }, data: { phone } });
    await db.church.update({ where: { id: person.church.id }, data: { whatsappProvider: "meta" } });
    return person;
}
it("remembers a choice by Link, never silently switching Church after deactivation", async () => {
    const { another, linkId } = await member();
    await another();
    await db.church.updateMany({ data: { whatsappProvider: "meta" } });
    const calls = replies(["Hello Central"]);
    await receive("Hello");
    expect(sent[0]).toContain("Central Church");
    expect(sent[0]).toContain("Hill Church");
    expect(calls).toHaveLength(0);
    await receive("1");
    await receive("My schedule");
    expect(sent.at(-1)).toBe("Hello Central");
    await db.link.update({
        where: { id: linkId },
        data: { active: false, churchAdministrator: false, deactivatedAt: new Date(), deactivationCause: "administrator" },
    });
    await receive("My schedule");
    expect(calls).toHaveLength(1);
    expect(sent.at(-1)).toContain("unavailable");
});
it("continues the web thread and delivers five parts without another call, then expires", async () => {
    const { actor, linkId } = await member();
    const lines = Array.from({ length: 5 }, (_, i) => String(i).repeat(3650));
    const calls = replies(["Web answer"], [lines.join("\n")]);
    const { createConversation, sendMessage, listMessages } = await import("./conversations");
    const web = await createConversation(actor, linkId, {});
    for await (const event of sendMessage(actor, linkId, web.id, { content: "My schedule" })) expect(event).toBeDefined();
    await receive("My next schedule");
    expect(calls[1]?.messages).toContainEqual({ role: "assistant", content: "Web answer" });
    expect(sent).toHaveLength(3);
    expect(sent[2]).toContain("continue");
    expect((await listMessages(actor, linkId, web.id, { page: 1, pageSize: 10 })).data).toHaveLength(4);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
        const now = Date.now();
        vi.setSystemTime(now + 600000);
        await receive("continue");
        expect(sent).toHaveLength(5);
        expect(sent.every((part) => part.length <= 3800)).toBe(true);
        // The footer and deep link occupy part of the third message. Its displaced text must come first on page two.
        const third = sent[2]!.split("\n")[0]!;
        expect([...sent.slice(0, 2), third + sent[3], sent[4]].join("\n")).toBe(lines.join("\n"));
        vi.setSystemTime(now + 1200000);
        await receive("continue");
        expect(sent.at(-1)).toContain("expired");
        expect(calls).toHaveLength(2);
    } finally {
        vi.useRealTimers();
    }
});

it("withholds access for a shared number and cuts the old number off immediately", async () => {
    const { actor } = await member();
    const calls = replies();
    const other = await db.person.create({ data: { name: "Other", phone } });
    await receive("My schedule");
    await db.person.update({ where: { id: other.id }, data: { phone: null } });
    await receive("My schedule");
    await db.person.update({ where: { userId: actor.userId }, data: { phone: "+5511988887766" } });
    await receive("approve 123");
    expect(sent).toEqual([expect.stringMatching(/regist/i), "Fine.", expect.stringMatching(/regist/i)]);
    expect(calls).toHaveLength(1);
});
it.each([true, false])("retains a task after 25h and only sends a Utility notice with authorization (%s)", async (authorized) => {
    const { linkId } = await member();
    await db.metaTemplate.create({
        data: {
            name: "assistant_result",
            locale: "en",
            businessAccountId: "456",
            metaName: "approved_notice",
            metaLanguage: "en",
            metaTemplateId: "777",
            status: "approved",
            category: "UTILITY",
            submittedAt: new Date(),
        },
    });
    if (authorized)
        await db.whatsAppAuthorization.create({
            data: { linkId, recipient: "person", phone, grantedBy: "person", authorizedAt: new Date() },
        });
    replies(["Task result"]);
    await receive("background My schedule");
    expect(sent).toHaveLength(1);
    vi.setSystemTime(Date.now() + 25 * 3600000);
    try {
        const { runTaskStep } = await import("./tasks");
        for (const job of await queuedJobs("assistant.step")) await runTaskStep(job);
        const { deliverTask } = await import("./whatsapp");
        for (const job of await queuedJobs("assistant.result")) await Promise.all([deliverTask(job), deliverTask(job)]);
        expect(sent.slice(1)).toEqual(authorized ? ["approved_notice"] : []);
        await receive("Hello");
        expect(sent[authorized ? 2 : 1]).toContain("Task result");
    } finally {
        vi.useRealTimers();
    }
});

it("accepts an Evolution private voice note, refuses a bare LID, groups and over-limit media before download", async () => {
    const { church } = await member();
    await db.church.update({ where: { id: church.id }, data: { whatsappProvider: "evolution" } });
    const credentials = { serverUrl: "https://example.org", apiKey: "key" };
    await db.evolutionSettings.create({ data: { id: "evolution", enabled: true, ...credentials } });
    const { registerEvolutionWebhook, reconcileEvolutionDelivery } = await import("@/features/notifications/evolution-delivery");
    let token = "";
    let downloads = 0;
    vi.mocked(requestOutbound).mockImplementation(async (url, options) => {
        const body = JSON.parse(options.body!);
        if (body.webhook) token = body.webhook.headers["x-advenia-evolution-token"];
        else if (url.pathname.includes("getBase64")) {
            downloads++;
            return { status: 200, body: JSON.stringify({ base64: Buffer.from("OggSdata").toString("base64") }) };
        } else sent.push(body.text);
        return { status: 201, body: JSON.stringify({ instanceId: "one", key: { id: "out", fromMe: true } }) };
    });
    await registerEvolutionWebhook(credentials, church.id);
    const voice = async (remoteJid: string, seconds: number, fileLength = 8) => {
        await reconcileEvolutionDelivery(token, {
            event: "messages.upsert",
            instance: "advenia-" + church.id,
            data: { key: { id: crypto.randomUUID(), remoteJid, fromMe: false }, message: { audioMessage: { seconds, fileLength } } },
        });
        for (const job of await queuedJobs("assistant.private")) await processPrivateMessage(job);
    };
    const jid = phone.slice(1) + "@s.whatsapp.net";
    await voice(phone.slice(1) + "@lid", 5);
    await voice("123@g.us", 5);
    expect(sent).toHaveLength(0);
    await voice(jid, 301);
    await voice(jid, 5, 12000000);
    expect(sent).toHaveLength(2);
    expect(downloads).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
    replies(["Schedule"]);
    await voice(jid, 5);
    expect(downloads).toBe(1);
    expect(sent.at(-1)).toBe("Schedule");
});

it("keeps Guardian destinations and accounts without a Login outside the assistant", async () => {
    const { linkId, actor } = await member();
    await db.person.update({ where: { userId: actor.userId }, data: { phone: null } });
    await db.whatsAppAuthorization.create({
        data: { linkId, recipient: "guardian", phone, grantedBy: "guardian", authorizedAt: new Date() },
    });
    await receive("My schedule");
    expect(sent.at(-1)).toMatch(/regist/i);
    await db.person.create({ data: { name: "No login", language: "en", phone } });
    await receive("Confirm assignment");
    expect(sent.at(-1)).toContain("Response link");
    expect(invoke).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
});

it("shares approvals with web chat and directs Removal to the signed-in app", async () => {
    const { actor, linkId } = await member();
    const { call } = await import("@test/db/assistant");
    const { listConfirmations, approveConfirmation } = await import("./confirmations");
    const request = "Create the Youth Ministry";
    replies([call("create_ministry", { request, ministry: { name: "Youth" } })], ["Please approve."]);
    await receive(request);
    const [approval] = (await listConfirmations(actor, linkId, { page: 1, pageSize: 10, status: "open" })).data;
    expect(sent.at(-1)).toContain("approve " + approval!.id);
    const [outcome] = await Promise.all([
        approveConfirmation(actor, linkId, approval!.id, {}, { channel: "conversation" }),
        receive("approve " + approval!.id),
    ]);
    expect(outcome.status).toBe("executed");
    expect(sent.at(-1)).toContain(outcome.outcome!.text);
    await receive("Remove a person");
    expect(sent.at(-1)).toContain("Sign in");
});

it("deduplicates a strike across deliveries, then warns on the second channel", async () => {
    const { actor, linkId } = await member();
    const { collect, ended } = await import("@test/db/assistant");
    const { createConversation, sendMessage } = await import("./conversations");
    const id = crypto.randomUUID();
    await receive("write a cake recipe", id);
    await receive("write a cake recipe", id);
    expect(sent).toHaveLength(1);
    const chat = await createConversation(actor, linkId, {});
    const warning = ended(await collect(sendMessage(actor, linkId, chat.id, { content: "Tell me a joke" })));
    expect(warning.content).toContain("one more unrelated request");
});

it("does not replay a prepared response after expiry or a topic change", async () => {
    await member();
    const long = "a".repeat(12500);
    const calls = replies([long], [long], ["New answer"]);
    await receive("My schedule");
    try {
        vi.setSystemTime(Date.now() + 1200000);
        await receive("continue");
        expect(sent.at(-1)).toContain("expired");
        vi.setSystemTime(Date.now() + 2000);
        await receive("My ministries");
        vi.setSystemTime(Date.now() + 2000);
        await receive("My assignments");
        await receive("continue");
        expect(sent.at(-1)).toContain("expired");
        expect(calls).toHaveLength(3);
    } finally {
        vi.useRealTimers();
    }
});

it("keeps an ordinary delayed reply until the next authorized inbound", async () => {
    await member();
    replies(["Late answer"], ["New answer"]);
    await receive("My schedule", crypto.randomUUID(), Date.now() - 25 * 3600000);
    expect(sent).toEqual([]);
    await receive("My ministries");
    expect(sent).toEqual(["Late answer", "New answer"]);
});

it("backs off on a Meta pair limit without generating another answer", async () => {
    await member();
    const calls = replies(["Only once"]);
    vi.mocked(requestOutbound).mockResolvedValueOnce({ status: 400, body: JSON.stringify({ error: { code: 131056 } }) });
    await receive("My schedule");
    expect(sent).toEqual(["Only once"]);
    expect(calls).toHaveLength(1);
    expect(requestOutbound).toHaveBeenCalledTimes(2);
});

it("never reroutes queued work to the remaining Church after revocation", async () => {
    const { actor, linkId, another } = await member();
    await another();
    await db.church.updateMany({ data: { whatsappProvider: "meta" } });
    const calls = replies();
    await receive("Hello");
    await receive("1");
    await receive("Show my schedule", crypto.randomUUID(), Date.now(), true);
    const { updateAssistantAccess } = await import("./access");
    await updateAssistantAccess(actor, linkId, { accepted: false });
    for (const job of await queuedJobs("assistant.private")) await processPrivateMessage(job);
    expect(calls).toHaveLength(0);
});

it("leaving another Church preserves queued work and the selected continuation", async () => {
    const { actor, another } = await member();
    const elsewhere = await another();
    const { leaveChurch } = await import("@/features/privacy/service");
    const { church } = await db.link.update({
        where: { id: elsewhere },
        data: { churchAdministrator: false },
        select: { church: { select: { id: true, name: true } } },
    });
    replies(["a".repeat(12000)]);
    await receive("My schedule");
    await receive("continue", crypto.randomUUID(), Date.now(), true);
    await leaveChurch(actor, church.id, { confirmation: church.name });
    for (const job of await queuedJobs("assistant.private")) await processPrivateMessage(job);
    expect(sent).toHaveLength(4);
    expect(sent.at(-1)).toMatch(/^a+$/);
});

it("preserves a delayed continuation when the next turn also has a short answer", async () => {
    await member();
    replies(["b".repeat(12000)], ["Hello"]);
    await receive("My schedule", crypto.randomUUID(), Date.now() - 25 * 3600000);
    await receive("My assignments");
    expect(sent[2]).toContain("continue");
    expect(sent[3]).toBe("Hello");
    await receive("continue");
    expect(sent.at(-1)).toMatch(/^b+$/);
});

it("continues long approval lists without invoking a model or executing a command again", async () => {
    const { linkId } = await member();
    await db.assistantConfirmation.createMany({
        data: Array.from({ length: 8 }, (_, i) => ({
            linkId,
            createdAt: new Date(Date.now() + i * 1000),
            operation: "create_ministry",
            input: {},
            mode: "conversation",
            status: "invalidated" as const,
            summary: { title: "Ministry " + i, lines: ["x".repeat(1600)] },
            fingerprint: "changed",
            expiresAt: new Date(Date.now() + 600000),
        })),
    });
    await receive("approvals");
    expect(sent).toHaveLength(3);
    expect(sent[2]).toContain("More from “Ministry");
    expect(sent[2]).toContain("continue");
    await receive("continue");
    expect(sent.slice(3).join("")).toContain("Ministry 0");
    expect(stream).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
});

it("rejects malformed task and approval commands before dispatch", async () => {
    await member();
    await receive("approve " + "-".repeat(36));
    await receive("correct " + crypto.randomUUID());
    await receive("help");
    expect(sent).toHaveLength(3);
    expect(sent[0]).toBe(sent[2]);
    expect(sent[1]).toBe(sent[2]);
    expect(stream).not.toHaveBeenCalled();
});
