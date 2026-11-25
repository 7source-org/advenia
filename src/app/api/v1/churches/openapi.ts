import { z } from "zod";
import {
    churchListItemSchema,
    churchSchema,
    createChurchSchema,
    listChurchesQuery,
    myChurchSchema,
    myChurchesQuery,
    updateChurchSchema,
} from "@/features/churches/schemas";
import { auditLogEntrySchema, listAuditLogsQuery } from "@/features/audit/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const Church = churchSchema.meta({ id: "Church" });
const ChurchListItem = churchListItemSchema.meta({ id: "ChurchListItem" });
const MyChurch = myChurchSchema.meta({ id: "MyChurch" });
// Documentation only: the English translator isn't needed to describe the shape
const CreateChurch = createChurchSchema(((key: string) => key) as never).meta({ id: "CreateChurch" });
const UpdateChurch = updateChurchSchema(((key: string) => key) as never).meta({ id: "UpdateChurch" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const withEtag = {
    ETag: { description: "Version of the resource — send it back in If-Match to update safely", schema: { type: "string" as const } },
};

registry.registerPath({
    method: "get",
    path: "/api/v1/churches",
    tags: ["Churches"],
    summary: "List Churches",
    description:
        "The Churches the caller can see: every Church (inactive ones too) for an Instance administrator; otherwise the active Churches where the caller has an active Link.",
    security: authenticated,
    request: { query: listChurchesQuery },
    responses: {
        200: json("Page of Churches", paginatedSchema(ChurchListItem)),
        400: error("Invalid query"),
        401: error("Missing or invalid credentials"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/churches",
    tags: ["Churches"],
    summary: "Create a Church",
    description:
        "Instance administrators only (`churches:manage`). `administratorEmail` becomes the first Church administrator: an e-mail that already has a login is linked at once; an unknown one gets a login (named `administratorName`) and an invitation e-mail in the Church's language. The slug becomes the first segment of the Church's pages: 3–63 lowercase letters, digits and single hyphens, never one of the app's own paths.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: CreateChurch } } } },
    responses: {
        201: { ...json("Created Church", Church), headers: withEtag },
        400: error("Invalid body (slug format or reserved slug, unknown country, time zone or language)"),
        401: error("Missing or invalid credentials"),
        403: error("Missing permission or API key scope"),
        409: error("CHURCH_SLUG_TAKEN: another Church already has this slug"),
        429: error("Rate limit exceeded, or too many invitations sent (the first administrator's e-mail had no login)"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}",
    tags: ["Churches"],
    summary: "Get a Church",
    security: authenticated,
    request: { params: z.object({ id: z.string() }) },
    responses: {
        200: { ...json("Church", Church), headers: withEtag },
        401: error("Missing or invalid credentials"),
        404: error("CHURCH_NOT_FOUND: no such Church, or none the caller can see"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "patch",
    path: "/api/v1/churches/{id}",
    tags: ["Churches"],
    summary: "Update a Church",
    description:
        "Only the fields sent change. `name`, `timeZone`, `country` and `defaultLanguage` are the Church administrators' (an Instance administrator who isn't one gets 403). `slug` is the Instance administrator's only, with the creation's rules; the old slug is not redirected, so links to it stop working. Send the ETag of `GET` in `If-Match` to fail with 412 when someone else changed the Church meanwhile.",
    security: authenticated,
    request: {
        params: z.object({ id: z.string() }),
        body: { content: { "application/json": { schema: UpdateChurch } } },
    },
    responses: {
        200: { ...json("Updated Church", Church), headers: withEtag },
        400: error("Invalid body (slug format or reserved slug, unknown country, time zone or language) or If-Match"),
        401: error("Missing or invalid credentials"),
        403: error("Not a Church administrator of this Church, or a slug change by anyone but an Instance administrator"),
        404: error("CHURCH_NOT_FOUND: no such Church, or none the caller can see"),
        409: error("CHURCH_SLUG_TAKEN: another Church already has this slug"),
        412: error("STALE_RESOURCE: the Church changed since the ETag sent in If-Match"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/me/churches",
    tags: ["Churches"],
    summary: "The caller's own Churches",
    description:
        "Active Churches where the caller has an active Link, with whether they administer each and when they last opened it (`lastUsedAt`: the most recent is where they land after signing in). An Instance administrator gets only their own too.",
    security: authenticated,
    request: { query: myChurchesQuery },
    responses: {
        200: json("Page of the caller's Churches", paginatedSchema(MyChurch)),
        400: error("Invalid query"),
        401: error("Missing or invalid credentials"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/audit-logs",
    tags: ["Audit"],
    summary: "A Church's audit log (newest first)",
    description:
        "Who did what and when inside this Church, including an Instance administrator's visit (`church.visit`, once per session). Its Church administrators read it; an Instance administrator reads any Church's. Same filters as the instance-level log.",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), query: listAuditLogsQuery },
    responses: {
        200: { description: "Entries", content: { "application/json": { schema: paginatedSchema(auditLogEntrySchema) } } },
        400: error("Invalid filters"),
        401: error("Missing or invalid credentials"),
        403: error("Linked to the Church without being one of its administrators"),
        404: error("CHURCH_NOT_FOUND: no such Church, or none the caller can see"),
    },
});
