import { createHmac } from "node:crypto";
import { administeredChurch, instanceAdministrator } from "@test/db/factories";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listChurches } from "@/features/churches/service";
import { getInstance } from "@/features/instance/service";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { requestOutbound } from "@/lib/webhooks/http";
import {
    getChurchWhatsAppSettings,
    getMetaSettings,
    listMetaTemplates,
    metaTemplateAvailability,
    reconcileMetaWebhook,
    submitMetaTemplate,
    updateChurchWhatsAppSettings,
    updateEvolutionSettings,
    updateMetaSettings,
    verifyMetaWebhook,
} from "./service";

vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), requestOutbound: vi.fn() }));

const credentials = {
    businessAccountId: "1000001",
    phoneNumberId: "2000002",
    accessToken: "sample-access-token",
    appSecret: "sample-app-secret",
    verifyToken: "sample-verify-token",
};

type Remote = { id: string; name: string; language: string; status: string; category: string; components: { type: string }[] };

/** A stubbed Graph API: the sender lookup, template search, creation and edits. */
function fakeGraph() {
    const templates: Remote[] = [];
    const requests: { method: string; path: string; body?: Record<string, unknown> }[] = [];
    let senderStatus = 200;
    vi.mocked(requestOutbound).mockImplementation(async (url, options) => {
        const body = options.body ? JSON.parse(options.body) : undefined;
        requests.push({ method: options.method, path: url.pathname, body });
        if (options.headers.authorization !== `Bearer ${credentials.accessToken}`) return { status: 401, body: "{}" };
        if (url.pathname.endsWith(`/${credentials.phoneNumberId}`)) {
            return { status: senderStatus, body: JSON.stringify({ id: credentials.phoneNumberId, display_phone_number: "+1 555 0100" }) };
        }
        if (url.pathname.endsWith(`/${credentials.businessAccountId}/message_templates`)) {
            if (options.method === "GET") {
                const name = url.searchParams.get("name");
                return { status: 200, body: JSON.stringify({ data: templates.filter((template) => template.name === name) }) };
            }
            const id = String(9000 + templates.length);
            templates.push({
                id,
                name: body.name,
                language: body.language,
                status: "PENDING",
                category: "UTILITY",
                components: body.components,
            });
            return { status: 200, body: JSON.stringify({ id, status: "PENDING", category: "UTILITY" }) };
        }
        const edited = templates.find((template) => url.pathname.endsWith(`/${template.id}`));
        if (edited && options.method === "POST") {
            Object.assign(edited, { status: "PENDING", category: "UTILITY", components: body.components });
            return { status: 200, body: JSON.stringify({ success: true }) };
        }
        return { status: 404, body: "{}" };
    });
    return {
        templates,
        requests,
        rejectSender() {
            senderStatus = 401;
        },
    };
}

function signed(payload: unknown, secret = credentials.appSecret) {
    const body = JSON.stringify(payload);
    return { body, signature: `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` };
}

function templateEvent(field: string, value: Record<string, unknown>, time: number, account = credentials.businessAccountId) {
    return signed({ object: "whatsapp_business_account", entry: [{ id: account, time, changes: [{ field, value }] }] });
}

const previousOrigin = env.NEXT_PUBLIC_APP_URL;
beforeEach(() => {
    vi.mocked(requestOutbound).mockReset();
    env.NEXT_PUBLIC_APP_URL = "https://advenia.example.org";
});
afterEach(() => {
    env.NEXT_PUBLIC_APP_URL = previousOrigin;
});

describe("Meta Cloud API sender settings", () => {
    it("keeps credentials write-only, checks them on enabling and offers Meta alongside EvolutionAPI", async () => {
        const graph = fakeGraph();
        const { actor } = await instanceAdministrator();
        const { context } = await administeredChurch();
        const initial = await getMetaSettings(actor);
        expect(initial).toMatchObject({
            enabled: false,
            hasAccessToken: false,
            webhookUrl: "https://advenia.example.org/api/v1/webhooks/meta",
        });

        await expect(updateMetaSettings(actor, { enabled: true, businessAccountId: credentials.businessAccountId })).rejects.toMatchObject({
            code: "META_SETTINGS_INCOMPLETE",
        });
        await expect(updateMetaSettings(context.actor, credentials)).rejects.toMatchObject({ status: 403 });
        await expect(updateMetaSettings({ ...actor, via: "apiKey" }, credentials)).rejects.toMatchObject({ code: "SESSION_REQUIRED" });

        const saved = await updateMetaSettings(actor, { ...credentials, enabled: true }, initial.updatedAt);
        expect(saved).toMatchObject({
            enabled: true,
            hasAccessToken: true,
            hasAppSecret: true,
            hasVerifyToken: true,
            displayPhoneNumber: "+1 555 0100",
        });
        for (const secret of [credentials.accessToken, credentials.appSecret, credentials.verifyToken]) {
            expect(JSON.stringify(saved)).not.toContain(secret);
            expect(JSON.stringify(await getMetaSettings(actor))).not.toContain(secret);
            expect(JSON.stringify(await getInstance())).not.toContain(secret);
        }
        const audits = await db.auditLog.findMany({
            where: { action: "instance.whatsapp-meta-settings-updated" },
            select: { metadata: true },
        });
        expect(JSON.stringify(audits)).not.toContain(credentials.accessToken);
        await expect(updateMetaSettings(actor, { enabled: false }, initial.updatedAt)).rejects.toMatchObject({ code: "STALE_RESOURCE" });
        await expect(updateMetaSettings(actor, { accessToken: null })).rejects.toMatchObject({ code: "META_SETTINGS_INCOMPLETE" });

        await updateEvolutionSettings(actor, { enabled: true, serverUrl: "https://whatsapp.example.com", apiKey: "sample-key" });
        expect(await getChurchWhatsAppSettings(context, { observe: false })).toMatchObject({ choices: ["off", "evolution", "meta"] });
        await expect(updateChurchWhatsAppSettings(context, { provider: "meta" })).resolves.toMatchObject({
            provider: "meta",
            status: "connected",
        });
        const summary = async () =>
            (await listChurches(actor, { page: 1, pageSize: 50, sort: "name:asc" })).data.find(({ id }) => id === context.church.id)
                ?.whatsApp;
        expect(await summary()).toEqual({ provider: "meta", status: "connected" });

        // Disabling keeps the Church's selection and shows it unavailable
        await updateMetaSettings(actor, { enabled: false });
        expect(await getChurchWhatsAppSettings(context)).toMatchObject({
            provider: "meta",
            status: "unavailable",
            choices: ["off", "evolution"],
        });
        expect(await summary()).toEqual({ provider: "meta", status: "unavailable" });
        await expect(updateChurchWhatsAppSettings(context, { provider: "meta" })).resolves.toMatchObject({ status: "unavailable" });
        await updateChurchWhatsAppSettings(context, { provider: "off" });
        await expect(updateChurchWhatsAppSettings(context, { provider: "meta" })).rejects.toMatchObject({
            code: "WHATSAPP_PROVIDER_UNAVAILABLE",
        });

        graph.rejectSender();
        await expect(updateMetaSettings(actor, { enabled: true, accessToken: "another-token" })).rejects.toMatchObject({
            code: "META_CREDENTIALS_REJECTED",
        });
        expect(await getMetaSettings(actor)).toMatchObject({ enabled: false, hasAccessToken: true });
    });
});

describe("Meta template approval", () => {
    async function configured() {
        const graph = fakeGraph();
        const { actor } = await instanceAdministrator();
        await updateMetaSettings(actor, { ...credentials, enabled: true });
        return { graph, actor };
    }

    it("lists every shipped variant and submits it with the public origin and the mapped language", async () => {
        const { graph, actor } = await configured();
        const catalogue = await listMetaTemplates(actor);
        expect(catalogue.origin).toBe("https://advenia.example.org");
        expect(catalogue.variants).toHaveLength(15);
        expect(catalogue.variants.find(({ name, locale }) => name === "assignments" && locale === "es-419")).toMatchObject({
            metaLanguage: "es",
            link: true,
            status: "notSubmitted",
            reason: "notSubmitted",
            sendable: false,
            submittable: true,
        });

        const submitted = await submitMetaTemplate(actor, { name: "assignments", locale: "pt-BR" });
        expect(submitted).toMatchObject({ status: "pending", category: "UTILITY", reason: "pending", submittable: false });
        const created = graph.requests.find(({ method, path }) => method === "POST" && path.endsWith("/message_templates"))!;
        expect(created.body).toMatchObject({ language: "pt_BR", category: "UTILITY", parameter_format: "NAMED" });
        expect(created.body!.name).toMatch(/^advenia_assignments_[0-9a-f]{10}$/);
        expect(JSON.stringify(created.body)).toContain("Igreja Central");
        expect(created.body!.components).toContainEqual({
            type: "BUTTONS",
            buttons: [
                {
                    type: "URL",
                    text: "Abrir detalhes",
                    url: "https://advenia.example.org/whatsapp-action/{{1}}",
                    example: ["https://advenia.example.org/whatsapp-action/example-access-token"],
                },
            ],
        });
        await expect(submitMetaTemplate(actor, { name: "assignments", locale: "pt-BR" })).rejects.toMatchObject({
            code: "META_TEMPLATE_NOT_SUBMITTABLE",
        });
        const withoutLink = await submitMetaTemplate(actor, { name: "consent_recorded", locale: "en" });
        expect(withoutLink).toMatchObject({ link: false, status: "pending" });
        expect(graph.templates.at(-1)).toMatchObject({ name: "advenia_consent_recorded", language: "en" });
        expect(graph.templates.at(-1)!.components.map(({ type }) => type)).toEqual(["BODY"]);
        const audit = await db.auditLog.findFirst({
            where: { action: "instance.whatsapp-template-submitted" },
            select: { metadata: true },
        });
        expect(audit?.metadata).toMatchObject({ template: "assignments", locale: "pt-BR" });

        // Another business account has reviewed nothing yet
        await updateMetaSettings(actor, { businessAccountId: "1000009" });
        const moved = await listMetaTemplates(actor);
        expect(moved.variants.find(({ name, locale }) => name === "assignments" && locale === "pt-BR")).toMatchObject({
            status: "notSubmitted",
            submittable: true,
        });
        expect(await metaTemplateAvailability("consent_recorded", "en")).toEqual({ sendable: false, reason: "notSubmitted" });
    });

    it("rejects unauthorized and incomplete submissions", async () => {
        fakeGraph();
        const { actor } = await instanceAdministrator();
        const { context } = await administeredChurch();
        await expect(submitMetaTemplate(context.actor, { name: "reminder", locale: "en" })).rejects.toMatchObject({ status: 403 });
        await expect(listMetaTemplates({ ...actor, via: "apiKey" })).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
        await expect(submitMetaTemplate(actor, { name: "reminder", locale: "en" })).rejects.toMatchObject({
            code: "META_SETTINGS_INCOMPLETE",
        });
        await updateMetaSettings(actor, { businessAccountId: credentials.businessAccountId, accessToken: credentials.accessToken });
        env.NEXT_PUBLIC_APP_URL = "http://advenia.example.org";
        await expect(submitMetaTemplate(actor, { name: "reminder", locale: "en" })).rejects.toMatchObject({
            code: "META_ORIGIN_NOT_HTTPS",
        });
        expect((await listMetaTemplates(actor)).variants.find(({ name }) => name === "reminder")).toMatchObject({ submittable: false });
        await expect(submitMetaTemplate(actor, { name: "consent_recorded", locale: "en" })).resolves.toMatchObject({ status: "pending" });
    });

    it("applies authenticated approval, pause and category events consistently, ignoring forged and stale ones", async () => {
        const { graph, actor } = await configured();
        await submitMetaTemplate(actor, { name: "reminder", locale: "es-419" });
        const remote = graph.templates[0];
        const ref = { message_template_id: Number(remote.id), message_template_name: remote.name, message_template_language: "es" };
        const variant = async () =>
            (await listMetaTemplates(actor)).variants.find(({ name, locale }) => name === "reminder" && locale === "es-419");

        const approved = templateEvent("message_template_status_update", { ...ref, event: "APPROVED", reason: "NONE" }, 1_800_000_100);
        await expect(reconcileMetaWebhook(approved.body, "sha256=" + "0".repeat(64))).rejects.toMatchObject({ status: 401 });
        const forged = signed(JSON.parse(approved.body), "another-secret");
        await expect(reconcileMetaWebhook(forged.body, forged.signature)).rejects.toMatchObject({ status: 401 });
        await expect(reconcileMetaWebhook(approved.body, null)).rejects.toMatchObject({ status: 401 });
        expect(await variant()).toMatchObject({ status: "pending" });

        await reconcileMetaWebhook(approved.body, approved.signature);
        await reconcileMetaWebhook(approved.body, approved.signature);
        expect(await variant()).toMatchObject({ status: "approved", sendable: true, reason: null, providerReason: null });
        expect(await metaTemplateAvailability("reminder", "es-419")).toMatchObject({
            sendable: true,
            metaLanguage: "es",
            metaName: remote.name,
        });

        const paused = templateEvent("message_template_status_update", { ...ref, event: "PAUSED", reason: "LOW_QUALITY" }, 1_800_000_300);
        await reconcileMetaWebhook(paused.body, paused.signature);
        // A redelivered older approval does not undo the pause
        await reconcileMetaWebhook(approved.body, approved.signature);
        expect(await variant()).toMatchObject({ status: "paused", sendable: false, reason: "paused", providerReason: "LOW_QUALITY" });
        expect(await metaTemplateAvailability("reminder", "es-419")).toEqual({ sendable: false, reason: "paused" });

        const reinstated = templateEvent("message_template_status_update", { ...ref, event: "REINSTATED" }, 1_800_000_400);
        await reconcileMetaWebhook(reinstated.body, reinstated.signature);
        const marketing = templateEvent(
            "template_category_update",
            { ...ref, previous_category: "UTILITY", new_category: "MARKETING" },
            1_800_000_500,
        );
        await reconcileMetaWebhook(marketing.body, marketing.signature);
        await reconcileMetaWebhook(marketing.body, marketing.signature);
        expect(await variant()).toMatchObject({
            status: "approved",
            category: "MARKETING",
            sendable: false,
            reason: "marketing",
            submittable: true,
        });
        expect(await metaTemplateAvailability("reminder", "es-419")).toEqual({ sendable: false, reason: "marketing" });

        // Another account's or an unknown template's events change nothing
        const otherAccount = templateEvent("template_category_update", { ...ref, new_category: "UTILITY" }, 1_800_000_600, "3000003");
        await reconcileMetaWebhook(otherAccount.body, otherAccount.signature);
        const unknown = templateEvent(
            "message_template_status_update",
            { ...ref, message_template_id: 1, event: "DISABLED" },
            1_800_000_600,
        );
        await reconcileMetaWebhook(unknown.body, unknown.signature);
        expect(await variant()).toMatchObject({ category: "MARKETING", status: "approved" });

        // Resubmitting a Marketing classification edits the same template for review as Utility
        Object.assign(remote, { status: "APPROVED", category: "MARKETING" });
        await expect(submitMetaTemplate(actor, { name: "reminder", locale: "es-419" })).resolves.toMatchObject({
            status: "pending",
            category: "UTILITY",
        });
        expect(graph.templates).toHaveLength(1);
        expect(graph.requests.filter(({ method, path }) => method === "POST" && path.endsWith(`/${remote.id}`))).toHaveLength(1);
        // The edit keeps the template id: events from before it, redelivered, cannot undo the new review
        for (const stale of [marketing, paused, reinstated]) await reconcileMetaWebhook(stale.body, stale.signature);
        expect(await variant()).toMatchObject({ status: "pending", category: "UTILITY", reason: "pending" });
        const reviewed = templateEvent("message_template_status_update", { ...ref, event: "APPROVED" }, 1_800_000_700);
        await reconcileMetaWebhook(reviewed.body, reviewed.signature);
        expect(await variant()).toMatchObject({ status: "approved", category: "UTILITY", sendable: true });
    });

    it("needs an approved replacement for a new public origin, and adopts a submission whose answer was lost", async () => {
        const { graph, actor } = await configured();
        await submitMetaTemplate(actor, { name: "assignments", locale: "en" });
        await submitMetaTemplate(actor, { name: "consent_recorded", locale: "en" });
        for (const remote of graph.templates) {
            const approved = templateEvent(
                "message_template_status_update",
                { message_template_id: remote.id, message_template_name: remote.name, message_template_language: "en", event: "APPROVED" },
                1_800_000_000,
            );
            await reconcileMetaWebhook(approved.body, approved.signature);
        }
        expect(await metaTemplateAvailability("assignments", "en")).toMatchObject({
            sendable: true,
            origin: "https://advenia.example.org",
        });

        env.NEXT_PUBLIC_APP_URL = "https://church.example.net";
        expect(await metaTemplateAvailability("assignments", "en")).toEqual({ sendable: false, reason: "originChanged" });
        expect(await metaTemplateAvailability("consent_recorded", "en")).toMatchObject({ sendable: true });
        const variant = (await listMetaTemplates(actor)).variants.find(({ name, locale }) => name === "assignments" && locale === "en");
        expect(variant).toMatchObject({ status: "approved", reason: "originChanged", submittable: true });

        // The replacement already reached Meta, but the answer to the first attempt was lost
        const replacementName = graph.templates[0].name.replace(/_[0-9a-f]{10}$/, "") + "_";
        await submitMetaTemplate(actor, { name: "assignments", locale: "en" });
        const replacement = graph.templates.at(-1)!;
        expect(replacement.name.startsWith(replacementName)).toBe(true);
        expect(replacement.name).not.toBe(graph.templates[0].name);
        expect(JSON.stringify(replacement.components)).toContain("https://church.example.net/whatsapp-action/{{1}}");
        await db.metaTemplate.delete({ where: { name_locale: { name: "assignments", locale: "en" } } });
        await expect(submitMetaTemplate(actor, { name: "assignments", locale: "en" })).resolves.toMatchObject({ status: "pending" });
        expect(graph.templates.filter(({ name }) => name === replacement.name)).toHaveLength(1);
        expect(await metaTemplateAvailability("assignments", "en")).toEqual({ sendable: false, reason: "pending" });
    });

    it("answers the webhook subscription handshake only with the configured token", async () => {
        await configured();
        await expect(verifyMetaWebhook("subscribe", credentials.verifyToken, "challenge-1")).resolves.toBe("challenge-1");
        await expect(verifyMetaWebhook("subscribe", "wrong-token", "challenge-1")).rejects.toMatchObject({ status: 403 });
        await expect(verifyMetaWebhook("unsubscribe", credentials.verifyToken, "challenge-1")).rejects.toMatchObject({ status: 403 });
    });
});
