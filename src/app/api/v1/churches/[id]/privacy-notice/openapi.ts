import { z } from "zod";
import {
    listNoticeVersionsQuery,
    privacyNoticeDraftSchema,
    privacyNoticeQuery,
    privacyNoticeSchema,
    privacyNoticeVersionSchema,
    publishNoticeSchema,
    saveNoticeDraftSchema,
} from "@/features/privacy/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const PrivacyNotice = privacyNoticeSchema.meta({ id: "PrivacyNotice" });
const PrivacyNoticeVersion = privacyNoticeVersionSchema.meta({ id: "PrivacyNoticeVersion" });
const PrivacyNoticeDraft = privacyNoticeDraftSchema.meta({ id: "PrivacyNoticeDraft" });
// Documentation only: the English translator isn't needed to describe the shape
const SaveNoticeDraft = saveNoticeDraftSchema(((key: string) => key) as never).meta({ id: "SaveNoticeDraft" });
const PublishNotice = publishNoticeSchema(((key: string) => key) as never).meta({ id: "PublishNotice" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const withEtag = {
    ETag: { description: "Version of the draft — send it back in If-Match to save safely", schema: { type: "string" as const } },
};
const params = z.object({ id: z.string() });
const notFound = error("CHURCH_NOT_FOUND: no such Church, or none the caller can see");
const SANITISED =
    "Texts are HTML kept to the notice's allowlist (`h2`, `h3`, `p`, `br`, `strong`, `em`, `ul`, `ol`, `li`, and `a` with `http`, `https` or `mailto` links), sanitised on every save, and served as stored.";

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/privacy-notice",
    tags: ["Privacy"],
    summary: "A Church's current Privacy notice",
    description: `Public, no authentication: the Church's current version in \`language\` when the version has it, else in the Church's default language, with its Data protection contact as it stands now (changing the contact cuts no new version). ${SANITISED}`,
    security: [],
    request: { params, query: privacyNoticeQuery },
    responses: {
        200: json("The current notice", PrivacyNotice),
        401: error("An API key that isn't valid"),
        404: error("CHURCH_NOT_FOUND: no such Church (or a deleted one); PRIVACY_NOTICE_NOT_FOUND: no version published yet"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/privacy-notice/draft",
    tags: ["Privacy"],
    summary: "The Privacy notice's draft",
    description: `The one editable draft of the Church's notice. On first read it is created from the ready text Advenia ships for the Church's country and default language (Brazil in pt-BR: a text written for the LGPD; elsewhere a generic one), filled with the Church's name and retention period; \`readyText\` names it. Church administrators and the Instance administrator. ${SANITISED}`,
    security: authenticated,
    request: { params },
    responses: {
        200: { ...json("The draft", PrivacyNoticeDraft), headers: withEtag },
        401: error("Missing or invalid credentials"),
        403: error("Linked to the Church without being one of its administrators"),
        404: notFound,
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "put",
    path: "/api/v1/churches/{id}/privacy-notice/draft",
    tags: ["Privacy"],
    summary: "Save the Privacy notice's draft",
    description: `Each language sent in \`texts\` replaces its text; a blank one drops that translation; languages left out stay. Nothing is published: publishing is its own step. At most about 20,000 characters of text per language, markup aside. Church administrators only (their API keys included); audited as \`privacyNotice.draft-update\` with the languages changed. Send the ETag of \`GET\` in \`If-Match\` to fail with 412 when someone else saved meanwhile. ${SANITISED}`,
    security: authenticated,
    request: { params, body: { content: { "application/json": { schema: SaveNoticeDraft } } } },
    responses: {
        200: { ...json("The saved draft", PrivacyNoticeDraft), headers: withEtag },
        400: error("Invalid body or If-Match; NOTICE_TOO_LONG: a language's text is over the limit"),
        401: error("Missing or invalid credentials"),
        403: error("Not a Church administrator of this Church, or an API key without the write scope"),
        404: notFound,
        412: error("STALE_RESOURCE: the draft changed since the ETag sent in If-Match"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/churches/{id}/privacy-notice/publish",
    tags: ["Privacy"],
    summary: "Publish the Privacy notice",
    description:
        "Publishes the draft as the Church's next version: immutable (never changed or deleted), numbered 1, 2, 3… per Church, with its date and publisher; any change, even a typo, is a new version. `summary` is required from version 2 and says what changed (up to 300 characters). Active people with given consent, or their Guardians, are notified through queued e-mails; their consent remains on its original version. It needs a text in the Church's default language and, for version 1, the Data protection contact. The draft stays as the published text for the next edit. The Church answers for the text it publishes: Advenia never publishes one for it. Church administrators only (their API keys included); audited as `privacyNotice.publish` with the number.",
    security: authenticated,
    request: { params, body: { content: { "application/json": { schema: PublishNotice } } } },
    responses: {
        201: json("The published version", PrivacyNoticeVersion),
        400: error(
            "Invalid body; CHANGE_SUMMARY_REQUIRED: versions 2 onwards require a short summary; NOTICE_TEXT_REQUIRED: no text in the Church's default language",
        ),
        401: error("Missing or invalid credentials"),
        403: error("Not a Church administrator of this Church, or an API key without the write scope"),
        404: notFound,
        409: error("DATA_PROTECTION_CONTACT_REQUIRED: version 1 needs the Church's Data protection contact"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/privacy-notice/versions",
    tags: ["Privacy"],
    summary: "The Privacy notice's published versions (newest first)",
    description: `Every version the Church published, so that it can always prove what someone consented to. Church administrators and the Instance administrator. ${SANITISED}`,
    security: authenticated,
    request: { params, query: listNoticeVersionsQuery },
    responses: {
        200: json("Page of versions", paginatedSchema(PrivacyNoticeVersion)),
        400: error("Invalid query"),
        401: error("Missing or invalid credentials"),
        403: error("Linked to the Church without being one of its administrators"),
        404: notFound,
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/privacy-notice/versions/{number}",
    tags: ["Privacy"],
    summary: "One published version of the Privacy notice",
    description: `Church administrators and the Instance administrator. ${SANITISED}`,
    security: authenticated,
    request: { params: params.extend({ number: z.number().int().min(1) }) },
    responses: {
        200: json("The version", PrivacyNoticeVersion),
        400: error("Invalid number"),
        401: error("Missing or invalid credentials"),
        403: error("Linked to the Church without being one of its administrators"),
        404: error("CHURCH_NOT_FOUND: no such Church, or none the caller can see; PRIVACY_NOTICE_VERSION_NOT_FOUND: no such version"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/churches/{id}/privacy-notice/draft/pull-ready-text",
    tags: ["Privacy"],
    summary: "Pull the latest ready text into the notice draft",
    description:
        "Church administrators only, including API keys. Replaces the default-language text, preserving translations, refreshes the Church name and retention placeholders, and records the shipped ready text version. Never publishes. Send If-Match to protect another administrator's edits. Audited as privacyNotice.ready-text-pull.",
    security: authenticated,
    request: { params },
    responses: {
        200: {
            ...json("The refreshed draft, including newer-ready-text and retention-mismatch signals", PrivacyNoticeDraft),
            headers: withEtag,
        },
        400: error("Invalid If-Match"),
        401: error("Missing credentials"),
        403: error("Not a Church administrator or missing write scope"),
        404: notFound,
        412: error("The draft changed since If-Match"),
        429: error("Rate limit exceeded"),
    },
});
