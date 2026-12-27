import { z } from "zod";
import {
    churchListItemSchema,
    churchSchema,
    createChurchSchema,
    deleteChurchSchema,
    listChurchesQuery,
    myChurchContextSchema,
    myChurchContextsQuery,
    updateChurchSchema,
} from "@/features/churches/schemas";
import { auditLogEntrySchema, listAuditLogsQuery } from "@/features/audit/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const Church = churchSchema.meta({ id: "Church" });
const ChurchListItem = churchListItemSchema.meta({ id: "ChurchListItem" });
const MyChurchContext = myChurchContextSchema.meta({ id: "MyChurchContext" });
// Documentation only: the English translator isn't needed to describe the shape
const CreateChurch = createChurchSchema(((key: string) => key) as never).meta({ id: "CreateChurch" });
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
        "The Churches the caller can see: every Church (inactive ones too) for an Instance administrator; otherwise the active Churches where the caller has an active Link. Includes `activePersonCount` (all active Links, including Guests and Links awaiting Consent) alongside `administratorCount`; `importedAt` and `importActivatedAt` tell when a Church import created it and when it was first activated since.",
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
        "Instance administrators only (`churches:manage`). `administratorEmail` names the first Church administrator: registered as a Person of the Church (named `administratorName`, or after the e-mail) and sent an Invitation \"as Church administrator\" (`POST /api/v1/invitations/{token}/accept`), in the Church's language, even when the e-mail already has a login: nothing is tied to a login until they accept, so until then the Church has no active administrator and only the Instance administrator acts on it. The caller's own e-mail links them at once with the role, as naming oneself does. The slug becomes the first segment of the Church's pages: 3–63 lowercase letters, digits and single hyphens, never one of the app's own paths. `defaultMinistries` lists the default Ministries it starts with (keys of `GET /api/v1/churches/{id}/ministry-catalog`), named in its default language and created together with it: omitted means all eight, `[]` none. They are recorded in the Church's audit log and sent as no webhook event (the Church has no endpoints yet).",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: CreateChurch } } } },
    responses: {
        201: { ...json("Created Church", Church), headers: withEtag },
        400: error("Invalid body (slug format or reserved slug, unknown country, time zone, language or default Ministry key)"),
        401: error("Missing or invalid credentials"),
        403: error("Missing permission or API key scope"),
        409: error("CHURCH_SLUG_TAKEN: another Church already has this slug"),
        429: error("Rate limit exceeded, or too many invitations sent"),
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
        "Only the fields sent change. `requireConsent` defaults to true; turning it on sends nothing. Changes are audited as `church.requireConsent.update`. `confirmationDeadlineDays` (integer 1–365, or null to disable) sets the optional confirmation deadline for newly published Schedules without changing previously announced deadlines. `reminderDays` (up to 3 distinct integers 1–30, kept largest first; `[]` for none) sets how many days before each Service its people are reminded, at the Service's local time; reminders not yet sent follow it. `name`, `timeZone`, `country`, `defaultLanguage`, `requireConsent`, `retentionMonths`, `confirmationDeadlineDays`, `reminderDays` and `dataProtectionContact` are the Church administrators' (an Instance administrator who isn't one gets 403). A time zone change keeps local hours and updates future Services that still inherit their hours from a series. Started Services, individually timed Services and published plans keep their stored zone. Skipped or repeated endpoints on affected Services become pending. `dataProtectionContact` (`{ name, email, phone }`) replaces the whole Data protection contact, who answers the Church's people about their data: a name (a person or a role, up to 100 characters), an e-mail and an optional phone, typed national (read as one of the Church's country) or international and stored in E.164; leaving the phone out drops it. It is required to publish the Privacy notice, can be changed but not cleared, cuts no new notice version and shows at once wherever it appears; it is audited as `church.dataProtectionContact.update`, naming only the fields changed. `slug` and `active` are the Instance administrator's only: the slug with the creation's rules (the old one is not redirected, so links to it stop working); `active: false` deactivates the Church (hidden from its people, data intact; the Instance administrator may still name its administrators); the first `active: true` of an imported Church sends their Invitations to those who were its Church administrators. Send the ETag of `GET` in `If-Match` to fail with 412 when someone else changed the Church meanwhile.",
    security: authenticated,
    request: {
        params: z.object({ id: z.string() }),
        headers: z.object({ "If-Match": z.string().optional() }),
        body: { content: { "application/json": { schema: UpdateChurch } } },
    },
    responses: {
        200: { ...json("Updated Church", Church), headers: withEtag },
        400: error(
            "Invalid body (slug format or reserved slug, unknown country, time zone or language; PHONE_INVALID: the contact's phone) or If-Match",
        ),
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
    path: "/api/v1/me/church-contexts",
    tags: ["Churches"],
    summary: "The caller's active Church contexts",
    description:
        "Active Churches where the caller has an active Link, with whether they administer each, when they last opened it (`lastUsedAt`: the most recent is where they land after signing in), and `hasPendingPersonalAction` (strictly read-only: true when the caller has a pending published Assignment needing response, a received Pending Swap or Handover whose involved Services have not started yet, or — for interactive sessions only — an active own Consent prompt; never triggered by leader or administrator operational items). An Instance administrator gets only their own too.",
    security: authenticated,
    request: { query: myChurchContextsQuery },
    responses: {
        200: json("Page of the caller's Churches", paginatedSchema(MyChurchContext)),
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

registry.registerPath({
    method: "delete",
    path: "/api/v1/churches/{id}",
    tags: ["Churches"],
    summary: "Delete a Church for good",
    description:
        "Instance administrators only, from a signed-in session (an API key gets 403 SESSION_REQUIRED). The body confirms with the Church's exact name (surrounding spaces ignored). Deleting is logical: the Church is gone for everyone, the Instance administrator included, and its slug is free again (there is no restore); its Ministries and audit log stay in the database, but not its people's data: every Link in it is removed as removing a Person does (Persons without a login go entirely; logins keep their other Churches), recorded as `link.remove` with the reason `churchDeletion`. A deleted Church delivers no events, so no `person.removed` goes out. An instance-level audit entry (`church.delete`) keeps its id and name.",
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
