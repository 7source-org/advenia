import { z } from "zod";
import { churchWhatsAppSettingsSchema, updateChurchWhatsAppSettingsSchema } from "@/features/whatsapp/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const path = "/api/v1/churches/{id}/whatsapp-settings";
const tags = ["Churches"];
const security = [{ sessionCookie: [] }];
const params = z.object({ id: z.string() });
const headers = z.object({ "If-Match": z.string().optional() });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const responses = {
    200: {
        description: "Selected provider, available choices and current pairing state",
        headers: { ETag: { schema: { type: "string" as const } } },
        content: { "application/json": { schema: churchWhatsAppSettingsSchema } },
    },
    401: error("Sign-in required"),
    403: error("Church administrator session required"),
    404: error("Church is not visible to the caller"),
};

registry.registerPath({
    method: "get",
    path,
    tags,
    summary: "Read Church WhatsApp settings and the current EvolutionAPI pairing QR",
    security,
    request: { params },
    responses: {
        ...responses,
        412: error("Settings changed while reading the provider state"),
        429: error("Provider operation limit reached"),
    },
});

registry.registerPath({
    method: "patch",
    path,
    tags,
    summary: "Select a WhatsApp provider or turn WhatsApp off",
    security,
    request: { params, headers, body: { content: { "application/json": { schema: updateChurchWhatsAppSettingsSchema } } } },
    responses: {
        ...responses,
        400: error("Invalid provider or version"),
        409: error("Provider unavailable or a request with this idempotency key is in progress"),
        412: error("Stale settings"),
        422: error("The idempotency key was used with different input"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "post",
    path: `${path}/pairing`,
    idempotency: false,
    tags,
    summary: "Start or resume EvolutionAPI pairing for the Church",
    security,
    request: { params, headers },
    responses: {
        ...responses,
        400: error("Invalid version"),
        409: error("EvolutionAPI is not selected or unavailable"),
        412: error("Stale settings"),
        429: error("Provider operation limit reached"),
        502: error("EvolutionAPI request failed"),
    },
});
