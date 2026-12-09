import { z } from "zod";
import {
    metaSettingsSchema,
    metaTemplateCatalogueSchema,
    metaTemplateNameSchema,
    metaTemplateVariantSchema,
    updateMetaSettingsSchema,
} from "@/features/whatsapp/schemas";
import { locales } from "@/i18n/config";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const path = "/api/v1/instance/whatsapp-providers/meta";
const security = [{ sessionCookie: [] }];
const response = {
    description: "Meta Cloud API sender settings, reporting which write-only credentials are set",
    headers: { ETag: { schema: { type: "string" } } },
    content: { "application/json": { schema: metaSettingsSchema } },
} as const;
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const denied = {
    401: error("Sign-in required"),
    403: error("Instance administrator session required"),
    429: error("Rate limit exceeded"),
};

registry.registerPath({
    method: "get",
    path,
    tags: ["Instance"],
    summary: "Read the Meta Cloud API sender settings as an Instance administrator",
    security,
    responses: { 200: response, ...denied },
});

registry.registerPath({
    method: "patch",
    path,
    tags: ["Instance"],
    summary: "Update the Meta Cloud API sender settings as an Instance administrator",
    description:
        "The access token, app secret and webhook verify token are write-only. Enabling needs every credential and checks the sender with Meta.",
    security,
    request: {
        headers: z.object({ "If-Match": z.string().optional() }),
        body: { content: { "application/json": { schema: updateMetaSettingsSchema } } },
    },
    responses: {
        200: response,
        400: error("Incomplete, invalid or rejected credentials"),
        ...denied,
        409: error("A request with this idempotency key is in progress"),
        412: error("Stale settings"),
        422: error("The idempotency key was used with different input"),
        502: error("Meta Cloud API did not respond as expected"),
    },
});

registry.registerPath({
    method: "get",
    path: `${path}/templates`,
    tags: ["Instance"],
    summary: "List the shipped Meta template variants with their approval state",
    description: "One entry per template and language. A variant is sendable only when approved as Utility for the current origin.",
    security,
    responses: {
        200: { description: "The template catalogue", content: { "application/json": { schema: metaTemplateCatalogueSchema } } },
        ...denied,
    },
});

registry.registerPath({
    method: "post",
    path: `${path}/templates/{name}/{locale}/submission`,
    tags: ["Instance"],
    summary: "Submit a Meta template variant for review",
    description:
        "Submits the variant as Utility with synthetic examples. A variant with a link uses the Instance's public HTTPS origin and the fixed action path as its button prefix.",
    security,
    request: { params: z.object({ name: metaTemplateNameSchema, locale: z.enum(locales) }) },
    responses: {
        200: { description: "The variant's submission state", content: { "application/json": { schema: metaTemplateVariantSchema } } },
        ...denied,
        404: error("Unknown template variant"),
        409: error("Already submitted, credentials missing or no HTTPS origin"),
        502: error("Meta Cloud API did not respond as expected"),
    },
});
