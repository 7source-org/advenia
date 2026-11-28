import { z } from "zod";
import {
    churchListItemSchema,
    churchLoginSchema,
    churchSchema,
    createChurchSchema,
    deleteChurchSchema,
    inviteToChurchSchema,
    listChurchLoginsQuery,
    listChurchesQuery,
    myChurchSchema,
    myChurchesQuery,
    updateChurchLoginSchema,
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
const ChurchLogin = churchLoginSchema.meta({ id: "ChurchLogin" });
const InviteToChurch = inviteToChurchSchema(((key: string) => key) as never).meta({ id: "InviteToChurch" });
const UpdateChurchLogin = updateChurchLoginSchema.meta({ id: "UpdateChurchLogin" });
const DeleteChurch = deleteChurchSchema(((key: string) => key) as never).meta({ id: "DeleteChurch" });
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
        "Instance administrators only (`churches:manage`). `administratorEmail` becomes the first Church administrator: an e-mail that already has a login is linked at once; an unknown one gets a login (named `administratorName`) and an invitation e-mail in the Church's language. The slug becomes the first segment of the Church's pages: 3–63 lowercase letters, digits and single hyphens, never one of the app's own paths. `defaultMinistries` lists the default Ministries it starts with (keys of `GET /api/v1/churches/{id}/ministry-catalog`), named in its default language and created together with it: omitted means all eight, `[]` none. They are recorded in the Church's audit log and sent as no webhook event (the Church has no endpoints yet).",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: CreateChurch } } } },
    responses: {
        201: { ...json("Created Church", Church), headers: withEtag },
        400: error("Invalid body (slug format or reserved slug, unknown country, time zone, language or default Ministry key)"),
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
        "Only the fields sent change. `name`, `timeZone`, `country` and `defaultLanguage` are the Church administrators' (an Instance administrator who isn't one gets 403). `slug` and `active` are the Instance administrator's only: the slug with the creation's rules (the old one is not redirected, so links to it stop working); `active: false` deactivates the Church (hidden from its people, data intact; the Instance administrator may still name its administrators). Send the ETag of `GET` in `If-Match` to fail with 412 when someone else changed the Church meanwhile.",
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

const loginParams = z.object({ id: z.string(), userId: z.string() });

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/users",
    tags: ["Churches"],
    summary: "Who has access to a Church",
    description:
        "The logins tied to the Church, deactivated ones included, with whether each is a Church administrator. Its Church administrators and the Instance administrator read it.",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), query: listChurchLoginsQuery },
    responses: {
        200: json("Page of the Church's logins", paginatedSchema(ChurchLogin)),
        400: error("Invalid query"),
        401: error("Missing or invalid credentials"),
        403: error("Linked to the Church without being one of its administrators"),
        404: error("CHURCH_NOT_FOUND: no such Church, or none the caller can see"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/churches/{id}/users",
    tags: ["Churches"],
    summary: "Give an e-mail access to a Church",
    description:
        "Church administrators only. An e-mail that has a login is linked at once (a deactivated Link is reactivated, without its old role); an unknown one gets a login (named `name`) and an invitation e-mail in the Church's language.",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), body: { content: { "application/json": { schema: InviteToChurch } } } },
    responses: {
        201: { ...json("The login's access to the Church", ChurchLogin), headers: withEtag },
        400: error("Invalid body"),
        401: error("Missing or invalid credentials"),
        403: error("Not one of the Church's administrators"),
        404: error("CHURCH_NOT_FOUND: no such Church, or none the caller can see"),
        409: error("CHURCH_LOGIN_EXISTS: the login already has access to the Church"),
        429: error("Rate limit exceeded, or too many invitations sent"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/users/{userId}",
    tags: ["Churches"],
    summary: "A login's access to a Church",
    security: authenticated,
    request: { params: loginParams },
    responses: {
        200: { ...json("The login's access to the Church", ChurchLogin), headers: withEtag },
        401: error("Missing or invalid credentials"),
        403: error("Linked to the Church without being one of its administrators"),
        404: error("CHURCH_NOT_FOUND / CHURCH_LOGIN_NOT_FOUND: no such Church, or the login has no access to it"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "patch",
    path: "/api/v1/churches/{id}/users/{userId}",
    tags: ["Churches"],
    summary: "Change a login's access to a Church",
    description:
        "Kept until People replaces it: `PATCH /api/v1/churches/{id}/persons/{personId}` with the same `active` and `churchAdministrator` (and naming oneself) holds the rules. Only the fields sent change, with that route's events: `person.deactivated`, `person.reactivated` and `church.administrator_added` / `_removed`, whose data is a `Person` (no longer `church.user_deactivated` nor a `ChurchLogin`). Deactivating drops the role and every Ministry leadership; reactivating restores none. The Church's last active administrator can't lose the role or be deactivated, whoever asks. Send the ETag in `If-Match` to fail with 412 when the access changed meanwhile.",
    security: authenticated,
    request: { params: loginParams, body: { content: { "application/json": { schema: UpdateChurchLogin } } } },
    responses: {
        200: { ...json("The login's access to the Church", ChurchLogin), headers: withEtag },
        400: error("Invalid body or If-Match"),
        401: error("Missing or invalid credentials"),
        403: error("Missing permission for the field sent"),
        404: error("CHURCH_NOT_FOUND / CHURCH_LOGIN_NOT_FOUND: no such Church, or the login has no access to it"),
        409: error("LAST_CHURCH_ADMINISTRATOR, or PERSON_INACTIVE: naming a deactivated login administrator"),
        412: error("STALE_RESOURCE: the access changed since the ETag sent in If-Match"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "delete",
    path: "/api/v1/churches/{id}",
    tags: ["Churches"],
    summary: "Delete a Church for good",
    description:
        "Instance administrators only, from a signed-in session (an API key gets 403 SESSION_REQUIRED). The body confirms with the Church's exact name (surrounding spaces ignored). Deleting is logical: the Church is gone for everyone, the Instance administrator included, and its slug is free again, while its data stays in the database (there is no restore); the logins themselves stay. An instance-level audit entry (`church.delete`) keeps its id and name.",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), body: { content: { "application/json": { schema: DeleteChurch } } } },
    responses: {
        204: { description: "Deleted" },
        400: error("CHURCH_NAME_MISMATCH: the name sent isn't the Church's; or an invalid body"),
        401: error("Missing or invalid credentials"),
        403: error("Not an Instance administrator, or SESSION_REQUIRED: called with an API key"),
        404: error("CHURCH_NOT_FOUND: no such Church, or none the caller can see"),
        429: error("Rate limit exceeded"),
    },
});
