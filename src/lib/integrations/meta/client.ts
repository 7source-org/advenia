import { setTimeout as delay } from "node:timers/promises";
import { ApiError } from "@/lib/api/errors";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { BlockedAddressError, openOutbound, requestOutbound } from "@/lib/webhooks/http";
import {
    metaErrorSchema,
    mediaMetadata,
    metaPhoneNumberSchema,
    metaSentSchema,
    metaTemplateCreatedSchema,
    metaTemplateEditedSchema,
    metaTemplateListSchema,
    type MetaRemoteTemplate,
} from "./schemas";

type Token = { accessToken: string };
type Sender = Token & { phoneNumberId: string };
type Account = Token & { businessAccountId: string };

const unavailable = () => new ApiError(502, "META_REQUEST_FAILED", "Meta Cloud API did not return a usable response");
const rejected = () => ApiError.badRequest("Meta Cloud API rejected the credentials", "META_CREDENTIALS_REJECTED");

async function request(
    { accessToken }: Token,
    operation: "sender" | "findTemplate" | "createTemplate" | "editTemplate" | "send" | "media",
    path: string,
    data?: object,
) {
    const start = Date.now();
    const log = await getLogger();
    const method = data ? "POST" : "GET";
    const readOnly = !data;
    async function attempt() {
        const response = await requestOutbound(new URL(`${env.META_GRAPH_API_URL}/${path}`), {
            method,
            body: data ? JSON.stringify(data) : undefined,
            headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
            allowPrivate: env.META_ALLOW_LOCAL_URLS,
            timeoutMs: readOnly ? 5000 : 10000,
            responseLimit: 500_000,
        });
        log.info({ provider: "meta", operation, method, status: response.status, duration: Date.now() - start });
        return response;
    }
    try {
        let response;
        try {
            response = await attempt();
        } catch (error) {
            if (!readOnly || error instanceof BlockedAddressError) throw error;
        }
        if (readOnly && (!response || response.status >= 500 || response.status === 429)) {
            await delay(250);
            return await attempt();
        }
        if (!response) throw unavailable();
        return response;
    } catch {
        log.info({ provider: "meta", operation, method, duration: Date.now() - start });
        throw unavailable();
    }
}

function json(body: string): unknown {
    try {
        return JSON.parse(body);
    } catch {
        throw unavailable();
    }
}

/** Meta answers an invalid or expired token, or an id it does not grant, with 400, 401 or 403. */
const credentialsRejected = (status: number) => status === 400 || status === 401 || status === 403;

/** Checks the sender credentials and returns the number as Meta displays it. */
export async function metaSenderNumber(sender: Sender) {
    const response = await request(sender, "sender", `${encodeURIComponent(sender.phoneNumberId)}?fields=display_phone_number`);
    if (credentialsRejected(response.status) || response.status === 404) throw rejected();
    if (response.status !== 200) throw unavailable();
    const result = metaPhoneNumberSchema.safeParse(json(response.body));
    if (!result.success || result.data.id !== sender.phoneNumberId) throw unavailable();
    return result.data.display_phone_number ?? null;
}

/** The account's template with this exact name and language, if Meta already has one. */
export async function findMetaTemplate(account: Account, name: string, language: string): Promise<MetaRemoteTemplate | null> {
    const query = new URLSearchParams({ name, fields: "id,name,language,status,category", limit: "100" });
    const response = await request(account, "findTemplate", `${encodeURIComponent(account.businessAccountId)}/message_templates?${query}`);
    if (credentialsRejected(response.status)) throw rejected();
    if (response.status !== 200) throw unavailable();
    const result = metaTemplateListSchema.safeParse(json(response.body));
    if (!result.success) throw unavailable();
    return result.data.data.find((template) => template.name === name && template.language === language) ?? null;
}

export type MetaTemplateDefinition = {
    name: string;
    language: string;
    components: object[];
};

export async function createMetaTemplate(account: Account, template: MetaTemplateDefinition) {
    const response = await request(account, "createTemplate", `${encodeURIComponent(account.businessAccountId)}/message_templates`, {
        ...template,
        category: "UTILITY",
        parameter_format: "NAMED",
    });
    if (credentialsRejected(response.status) && response.status !== 400) throw rejected();
    if (response.status !== 200) throw unavailable();
    const result = metaTemplateCreatedSchema.safeParse(json(response.body));
    if (!result.success) throw unavailable();
    return result.data;
}

/** Resubmits a rejected template's components; Meta reviews it again. */
export async function editMetaTemplate(account: Account, id: string, components: object[]) {
    const response = await request(account, "editTemplate", encodeURIComponent(id), { category: "UTILITY", components });
    if (credentialsRejected(response.status) && response.status !== 400) throw rejected();
    if (response.status !== 200 || !metaTemplateEditedSchema.safeParse(json(response.body)).success) throw unavailable();
}

export type MetaTemplateMessage = {
    to: string;
    name: string;
    language: string;
    /** Named body parameters */
    params: Record<string, string>;
    /** The URL button's suffix, for a template with a link */
    buttonSuffix?: string;
    /** Echoed in every status of this message: correlates them even when the response is lost */
    callbackData: string;
};

export type MetaSendResult =
    { status: "accepted"; messageId: string } | { status: "unknown" } | { status: "rejected"; transient: boolean; credentials: boolean };

function parsed(body: string): unknown {
    try {
        return JSON.parse(body);
    } catch {
        return null;
    }
}

/** Throughput and spam rate limits: Meta did not take the message, and asks to try again later. */
const transientCodes = new Set([4, 80007, 130429, 131048, 131056]);
/** An invalid or expired token, a missing permission, or a restricted account: the sender needs the administrator. */
const credentialCodes = new Set([0, 10, 190, 200, 368]);

/**
 * Sends an approved template. A definite error answer means Meta did not take the message; a lost or unusable answer,
 * or a server error, is ambiguous and is never replayed here.
 */
export async function sendMetaTemplate(sender: Sender, message: MetaTemplateMessage): Promise<MetaSendResult> {
    const components: object[] = [
        {
            type: "body",
            parameters: Object.entries(message.params).map(([name, text]) => ({ type: "text", parameter_name: name, text })),
        },
    ];
    if (message.buttonSuffix !== undefined) {
        components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: message.buttonSuffix }] });
    }
    try {
        const response = await request(sender, "send", `${encodeURIComponent(sender.phoneNumberId)}/messages`, {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: message.to.replace(/^\+/, ""),
            type: "template",
            template: { name: message.name, language: { code: message.language }, components },
            biz_opaque_callback_data: message.callbackData,
        });
        if (response.status === 200) {
            const sent = metaSentSchema.safeParse(parsed(response.body));
            return sent.success ? { status: "accepted", messageId: sent.data.messages[0]!.id } : { status: "unknown" };
        }
        if (response.status >= 500) return { status: "unknown" };
        const code = metaErrorSchema.safeParse(parsed(response.body)).data?.error.code;
        const credentials = response.status === 401 || response.status === 403 || (code !== undefined && credentialCodes.has(code));
        const transient = response.status === 429 || (code !== undefined && transientCodes.has(code));
        return { status: "rejected", transient: transient && !credentials, credentials };
    } catch {
        return { status: "unknown" };
    }
}

export async function sendMetaText(sender: Sender, to: string, text: string) {
    const response = await request(sender, "send", sender.phoneNumberId + "/messages", {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: to.slice(1),
        type: "text",
        text: { body: text, preview_url: false },
    });
    if (response.status === 200 && metaSentSchema.safeParse(parsed(response.body)).success) return { status: "accepted" as const };
    return {
        status: "rejected" as const,
        transient: response.status === 429 || metaErrorSchema.safeParse(parsed(response.body)).data?.error.code === 131056,
    };
}

export async function metaAudio(sender: Sender, id: string) {
    const response = await request(sender, "media", encodeURIComponent(id) + "?phone_number_id=" + sender.phoneNumberId);
    const info = mediaMetadata.safeParse(parsed(response.body)).data;
    if (response.status !== 200 || !info) throw unavailable();
    const url = new URL(info.url);
    // Never forward the Graph token to an arbitrary host named in a media response.
    if (url.origin !== new URL(env.META_GRAPH_API_URL).origin && url.origin !== "https://lookaside.fbsbx.com") throw unavailable();
    return {
        size: info.file_size,
        seconds: info.duration,
        download: async (max: number) => {
            const log = await getLogger();
            const start = Date.now();
            let status: number | undefined;
            let audio: Buffer | undefined;
            try {
                const response = await openOutbound(url, {
                    method: "GET",
                    headers: { authorization: "Bearer " + sender.accessToken },
                    timeoutMs: 12000,
                    allowPrivate: env.META_ALLOW_LOCAL_URLS,
                });
                status = response.status;
                if (status !== 200) {
                    response.body.destroy();
                    throw unavailable();
                }
                audio = Buffer.alloc(Math.min(max, info.file_size));
                let offset = 0;
                for await (const chunk of response.body) {
                    if (offset + chunk.length > audio.length) throw unavailable();
                    offset += chunk.copy(audio, offset);
                }
                if (offset !== info.file_size) throw unavailable();
                return audio;
            } catch {
                audio?.fill(0);
                throw unavailable();
            } finally {
                log.info({ provider: "meta", operation: "download", method: "GET", status, duration: Date.now() - start });
            }
        },
    };
}
