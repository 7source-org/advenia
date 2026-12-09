import { setTimeout as delay } from "node:timers/promises";
import { ApiError } from "@/lib/api/errors";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { BlockedAddressError, requestOutbound } from "@/lib/webhooks/http";
import {
    metaPhoneNumberSchema,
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
    operation: "sender" | "findTemplate" | "createTemplate" | "editTemplate",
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
