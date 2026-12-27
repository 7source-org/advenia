import { z } from "zod";
import {
    churchExportContentsSchema,
    churchExportSchema,
    listChurchExportsQuery,
    listedChurchExportSchema,
    requestChurchExportSchema,
} from "@/features/church-transfer/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const path = "/api/v1/churches/{id}/exports";
// Documentation only: the English translator isn't needed to describe the shape
const RequestChurchExport = requestChurchExportSchema(((key: string) => key) as never).meta({ id: "RequestChurchExport" });
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);

const churchParams = z.object({ id: z.string() });
const exportParams = churchParams.extend({ exportId: z.string() });
const audience = "For the Church's administrators, from a signed-in session only: an API key is refused, whatever its scopes.";
const common = {
    401: error("Missing or invalid credentials"),
    403: error("Called with an API key (SESSION_REQUIRED)"),
    429: error("Rate limit exceeded"),
};
const churchNotFound = "CHURCH_NOT_FOUND: no such Church within reach; NOT_FOUND: the caller doesn't administer it";
const exportNotFound = `${churchNotFound}; CHURCH_EXPORT_NOT_FOUND: no such export of this Church`;

registry.registerPath({
    method: "get",
    path: `${path}/contents`,
    tags: ["Churches"],
    summary: "What a Church export holds",
    description: `What goes into the file and what never leaves the Instance, with the warning about the personal data and minors' data it holds, in the caller's language (else the Church's): to be read before requesting an export. ${audience}`,
    security: authenticated,
    request: { params: churchParams },
    responses: {
        200: json("What is and is not exported", churchExportContentsSchema),
        ...common,
        404: error(churchNotFound),
    },
});

registry.registerPath({
    method: "get",
    path,
    tags: ["Churches"],
    summary: "List a Church's exports",
    description: `Every export of the Church, newest first, with who requested it, its state and expiry, and who downloaded it and when, as its audit log holds it: every copy that left. Someone since removed from the Church has no name. ${audience}`,
    security: authenticated,
    request: { params: churchParams, query: listChurchExportsQuery },
    responses: {
        200: json("The exports", paginatedSchema(listedChurchExportSchema)),
        ...common,
        400: error("Invalid pagination"),
        404: error(churchNotFound),
    },
});

registry.registerPath({
    method: "post",
    path,
    idempotency: false,
    tags: ["Churches"],
    summary: "Request a Church export",
    description: `Queues a job that writes the whole Church, as it is at one instant, to a file encrypted with the password, made only to move the Church to another Instance. Follow it with \`GET …/exports/{exportId}\`; whoever requested it is also told in the app and by e-mail. The password (12 to 128 characters) is never stored and cannot be recovered: without it the file can be neither opened nor imported. Exporting changes nothing else in the Church. Recorded in its audit log (\`church.export.requested\`). \`Idempotency-Key\` is not honoured here, since it would keep a trace of the password: a repeated request is refused while the first is in progress. ${audience}`,
    security: authenticated,
    request: { params: churchParams, body: { content: { "application/json": { schema: RequestChurchExport } } } },
    responses: {
        201: json("The export, queued", churchExportSchema),
        ...common,
        400: error("Invalid password; CHURCH_EXPORT_NOT_ACKNOWLEDGED: `acknowledged` is not `true`"),
        404: error(churchNotFound),
        429: error("More than 3 requests in an hour by this administrator, or rate limit exceeded"),
        409: error("CHURCH_EXPORT_IN_PROGRESS: another export of this Church is queued or being generated (`details.exportId`)"),
    },
});

registry.registerPath({
    method: "get",
    path: `${path}/{exportId}`,
    tags: ["Churches"],
    summary: "Read a Church export",
    description: `Its state: \`queued\`, \`generating\`, \`ready\` (downloadable until \`expiresAt\`, 7 days later), \`failed\` (\`failureCode\` says why; request another) or \`expired\`. ${audience}`,
    security: authenticated,
    request: { params: exportParams },
    responses: { 200: json("The export", churchExportSchema), ...common, 404: error(exportNotFound) },
});

registry.registerPath({
    method: "get",
    path: `${path}/{exportId}/file`,
    tags: ["Churches"],
    summary: "Download a Church export",
    description: `The encrypted \`.advenia\` file, as an attachment named after the Church's slug and the day it was ready. Any of the Church's administrators may download it, whoever requested it; each download is recorded in the audit log (\`church.export.downloaded\`). ${audience}`,
    security: authenticated,
    request: { params: exportParams },
    responses: {
        200: {
            description: "The file",
            content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } },
        },
        ...common,
        404: error(exportNotFound),
        409: error("CHURCH_EXPORT_NOT_READY: still in progress, or it failed"),
        410: error("CHURCH_EXPORT_EXPIRED: its 7 days are over and the file is gone"),
    },
});
