// A Church paired with a stubbed EvolutionAPI server. Test files that use it must mock the outbound transport with
// `vi.mock("@/lib/webhooks/http", { spy: true })` and reset `requestOutbound` before each test.
import { createHmac } from "node:crypto";
import { vi } from "vitest";
import { reconcileEvolutionDelivery } from "@/features/notifications/evolution-delivery";
import { deliveryLogQuery } from "@/features/notifications/schemas";
import { listDeliveryLog } from "@/features/notifications/service";
import { recordWhatsAppAuthorization } from "@/features/privacy/service";
import { META_LANGUAGES, type MetaTemplateName } from "@/features/whatsapp/meta-templates";
import {
    getChurchWhatsAppSettings,
    reconcileMetaWebhook,
    submitMetaTemplate,
    updateChurchWhatsAppSettings,
    updateEvolutionSettings,
    updateMetaSettings,
} from "@/features/whatsapp/service";
import type { Locale } from "@/i18n/config";
import { requestOutbound } from "@/lib/webhooks/http";
import { instanceAdministrator } from "./factories";
import { churchWithTwoMinistries } from "./notifications";

export const evolutionInstanceId = "sender-instance";

export function acceptedByProvider(id: string) {
    return { status: 201, body: JSON.stringify({ key: { id, fromMe: true }, instanceId: evolutionInstanceId, status: "PENDING" }) };
}

/** `churchWithTwoMinistries`, with EvolutionAPI enabled, selected and connected; `messages` collects every text sent. */
export async function connectedChurch(options: Parameters<typeof churchWithTwoMinistries>[0] = {}) {
    const state = await churchWithTwoMinistries(options);
    const { actor } = await instanceAdministrator();
    const instance = `advenia-${state.church.id}`;
    const messages: { id: string; number: string; text: string }[] = [];
    let token = "";
    let connectionState = "open";
    let send = (id: string) => Promise.resolve(acceptedByProvider(id));
    vi.mocked(requestOutbound).mockImplementation(async (url, options) => {
        if (url.pathname.startsWith("/instance/connectionState/")) {
            return { status: 200, body: JSON.stringify({ instance: { instanceName: instance, state: connectionState } }) };
        }
        if (url.pathname === `/webhook/set/${instance}`) {
            const { webhook } = JSON.parse(options.body!);
            token = webhook.headers["x-advenia-evolution-token"];
            return { status: 201, body: "{}" };
        }
        if (url.pathname === `/message/sendText/${instance}`) {
            const { number, text } = JSON.parse(options.body!);
            const id = `outbound-${messages.length + 1}`;
            messages.push({ id, number, text });
            return send(id);
        }
        throw Error("Unexpected EvolutionAPI request");
    });
    await updateEvolutionSettings(actor, { enabled: true, serverUrl: "https://whatsapp.example.com", apiKey: "test-key" });
    await updateChurchWhatsAppSettings(state.context, { provider: "evolution" });
    await getChurchWhatsAppSettings(state.context);
    return {
        ...state,
        instanceAdministrator: actor,
        messages,
        sendWith(handler: typeof send) {
            send = handler;
        },
        /** The connection state EvolutionAPI reports from now on (`open`, `close`, `connecting`...). */
        connectionWith(next: string) {
            connectionState = next;
        },
        /** The webhook header registered for the Church (empty until a send or pairing registered it). */
        webhookToken: () => token,
        /** EvolutionAPI's connection event for the Church. */
        connection: (next: string, authorization = token) =>
            reconcileEvolutionDelivery(authorization, { instance, event: "connection.update", data: { state: next } }),
        receipt: (keyId: string, status: string, authorization = token) =>
            reconcileEvolutionDelivery(authorization, {
                instance,
                event: "messages.update",
                data: { keyId, status, instanceId: evolutionInstanceId, fromMe: true },
            }),
        outbound: (id: string, text: string) =>
            reconcileEvolutionDelivery(token, {
                instance,
                event: "send.message",
                data: { key: { id, fromMe: true }, instanceId: evolutionInstanceId, message: { conversation: text } },
            }),
        log: async () => (await listDeliveryLog(state.context, deliveryLogQuery.parse({}))).data,
    };
}

export type ConnectedChurch = Awaited<ReturnType<typeof connectedChurch>>;

export const metaCredentials = {
    businessAccountId: "1000001",
    phoneNumberId: "2000002",
    accessToken: "sample-access-token",
    appSecret: "sample-app-secret",
    verifyToken: "sample-verify-token",
};

/** A Meta delivery the stubbed Graph API received. */
export type MetaSend = {
    id: string;
    to: string;
    name: string;
    language: string;
    params: Record<string, string>;
    buttonSuffix: string | null;
    callbackData: string;
};

/** A body signed with the app secret, as Meta delivers webhooks. */
export function signedMetaEvent(payload: unknown, secret = metaCredentials.appSecret) {
    const body = JSON.stringify(payload);
    return { body, signature: `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` };
}

/**
 * `churchWithTwoMinistries` using the Instance's Meta sender, through a stubbed Graph API: `sends` collects every
 * template message and `sendWith` answers them. Test files must mock `requestOutbound` (as `connectedChurch`) and set
 * an HTTPS `NEXT_PUBLIC_APP_URL`, which template links need.
 */
export async function metaChurch(options: Parameters<typeof churchWithTwoMinistries>[0] = {}) {
    const state = await churchWithTwoMinistries(options);
    const { actor } = await instanceAdministrator();
    const sends: MetaSend[] = [];
    const templates: { id: string; name: string; language: string; status: string; category: string }[] = [];
    let send = (id: string): Promise<{ status: number; body: string }> =>
        Promise.resolve({ status: 200, body: JSON.stringify({ messaging_product: "whatsapp", messages: [{ id }] }) });
    vi.mocked(requestOutbound).mockImplementation(async (url, options) => {
        const body = options.body ? JSON.parse(options.body) : undefined;
        if (url.pathname.endsWith(`/${metaCredentials.phoneNumberId}`)) {
            return { status: 200, body: JSON.stringify({ id: metaCredentials.phoneNumberId, display_phone_number: "+1 555 0100" }) };
        }
        if (url.pathname.endsWith(`/${metaCredentials.businessAccountId}/message_templates`)) {
            if (options.method === "GET") {
                const name = url.searchParams.get("name");
                return { status: 200, body: JSON.stringify({ data: templates.filter((template) => template.name === name) }) };
            }
            const template = {
                id: String(9000 + templates.length),
                name: body.name,
                language: body.language,
                status: "PENDING",
                category: "UTILITY",
            };
            templates.push(template);
            return { status: 200, body: JSON.stringify({ id: template.id, status: "PENDING", category: "UTILITY" }) };
        }
        if (url.pathname.endsWith(`/${metaCredentials.phoneNumberId}/messages`)) {
            const [bodyComponent, button] = body.template.components;
            const id = `wamid.${sends.length + 1}`;
            sends.push({
                id,
                to: body.to,
                name: body.template.name,
                language: body.template.language.code,
                params: Object.fromEntries(
                    bodyComponent.parameters.map((p: { parameter_name: string; text: string }) => [p.parameter_name, p.text]),
                ),
                buttonSuffix: button?.parameters[0].text ?? null,
                callbackData: body.biz_opaque_callback_data,
            });
            return send(id);
        }
        throw Error("Unexpected Graph API request");
    });
    await updateMetaSettings(actor, { enabled: true, ...metaCredentials });
    await updateChurchWhatsAppSettings(state.context, { provider: "meta" });
    /** Meta's status event for one template variant, as of now. */
    const templateStatus = (name: MetaTemplateName, locale: Locale, event: string, field = "message_template_status_update") => {
        const row = templates.find(
            (template) => template.name.startsWith(`advenia_${name}`) && template.language === META_LANGUAGES[locale],
        );
        if (!row) throw Error(`${name} ${locale} was not submitted`);
        const value =
            field === "message_template_status_update"
                ? { event, message_template_id: row.id, message_template_name: row.name, message_template_language: row.language }
                : {
                      new_category: event,
                      message_template_id: row.id,
                      message_template_name: row.name,
                      message_template_language: row.language,
                  };
        const { body, signature } = signedMetaEvent({
            object: "whatsapp_business_account",
            entry: [{ id: metaCredentials.businessAccountId, time: Math.floor(Date.now() / 1000), changes: [{ field, value }] }],
        });
        return reconcileMetaWebhook(body, signature);
    };
    return {
        ...state,
        instanceAdministrator: actor,
        sends,
        sendWith(handler: typeof send) {
            send = handler;
        },
        /** Submits the variant and has Meta approve it as Utility. */
        async approve(name: MetaTemplateName, locale: Locale = "en") {
            await submitMetaTemplate(actor, { name, locale });
            await templateStatus(name, locale, "APPROVED");
        },
        templateStatus,
        /** The Church records the Person's (or a minor's Guardian's) authorization for their current number. */
        authorize: (personId: string, recipient: "person" | "guardian" = "person") =>
            recordWhatsAppAuthorization(state.context, personId, { recipient, authorizedAt: "2028-10-01", source: "Signed form" }),
        /** Meta reports a status of a message, echoing the attempt reference unless told otherwise. */
        status(
            sent: Pick<MetaSend, "id" | "callbackData">,
            status: string,
            { echo = true, phoneNumberId = metaCredentials.phoneNumberId } = {},
        ) {
            const { body, signature } = signedMetaEvent({
                object: "whatsapp_business_account",
                entry: [
                    {
                        id: metaCredentials.businessAccountId,
                        changes: [
                            {
                                field: "messages",
                                value: {
                                    messaging_product: "whatsapp",
                                    metadata: { display_phone_number: "15550100", phone_number_id: phoneNumberId },
                                    statuses: [
                                        {
                                            id: sent.id,
                                            status,
                                            timestamp: String(Math.floor(Date.now() / 1000)),
                                            recipient_id: "5511987654321",
                                            ...(echo && { biz_opaque_callback_data: sent.callbackData }),
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                ],
            });
            return reconcileMetaWebhook(body, signature);
        },
        log: async () => (await listDeliveryLog(state.context, deliveryLogQuery.parse({}))).data,
    };
}

export type MetaChurch = Awaited<ReturnType<typeof metaChurch>>;
