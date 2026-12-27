import { z } from "zod";
import { churchImportSchema, listChurchImportsQuery, startChurchImportSchema } from "@/features/church-transfer/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const path = "/api/v1/church-imports";
// Documentation only: the English translator isn't needed to describe the shape
const StartChurchImport = startChurchImportSchema(((key: string) => key) as never).meta({ id: "StartChurchImport" });
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);

const audience = "For the Instance administrator, from a signed-in session only: an API key is refused, whatever its scopes.";
const common = {
    401: error("Missing or invalid credentials"),
    403: error("Not an Instance administrator (FORBIDDEN), or called with an API key (SESSION_REQUIRED)"),
    429: error("Rate limit exceeded"),
};

registry.registerPath({
    method: "get",
    path,
    tags: ["Churches"],
    summary: "List the Church imports",
    description: `Every import into this Instance, newest first: in progress, failed with the reason, or done with the Church it created. ${audience}`,
    security: authenticated,
    request: { query: listChurchImportsQuery },
    responses: {
        200: json("The imports", paginatedSchema(churchImportSchema)),
        ...common,
        400: error("Invalid pagination"),
    },
});

registry.registerPath({
    method: "post",
    path,
    idempotency: false,
    tags: ["Churches"],
    summary: "Import a Church",
    description: `Starts bringing a Church from another Instance, from its export sent before to \`POST /api/v1/uploads?purpose=churchImport\`. The password, the file's format and the address are checked at once; a refusal leaves the upload as it was, to be sent again with another password or \`slug\`. A job then checks the whole file and imports it, all or nothing. Follow it with \`GET ${path}/{importId}\`; an e-mail also tells when it ends, either way. The Church arrives deactivated, with new ids, every person without a login and never merged with someone already here, and sends nothing until it is activated. The file is erased when the import ends. \`Idempotency-Key\` is not honoured here, since it would keep a trace of the password: a repeated request is refused, its upload being used. ${audience}`,
    security: authenticated,
    request: { body: { content: { "application/json": { schema: StartChurchImport } } } },
    responses: {
        201: json("The import, queued", churchImportSchema),
        ...common,
        400: error(
            "Invalid body; UPLOAD_NOT_CLAIMABLE: no such upload of the caller, or already used; CHURCH_IMPORT_WRONG_PASSWORD; CHURCH_IMPORT_NOT_AN_EXPORT; CHURCH_IMPORT_FORMAT_TOO_NEW: made by a newer Advenia, update this Instance first; CHURCH_IMPORT_CORRUPTED: damaged or incomplete",
        ),
        409: error(
            "CHURCH_IMPORT_SLUG_TAKEN: another Church or the app has the address (`details.slug`, with `details.sourceChurchName`); send another `slug`",
        ),
        429: error("More than 5 starts in an hour by this administrator, whatever came of them, or rate limit exceeded"),
    },
});

registry.registerPath({
    method: "get",
    path: `${path}/{importId}`,
    tags: ["Churches"],
    summary: "Read a Church import",
    description: `Its state: \`queued\`, \`checking\` (reading the whole file, nothing written yet), \`importing\`, \`done\` (\`churchId\`) or \`failed\` (\`failureCode\` says why; nothing was kept, and another upload may be imported). ${audience}`,
    security: authenticated,
    request: { params: z.object({ importId: z.string() }) },
    responses: { 200: json("The import", churchImportSchema), ...common, 404: error("CHURCH_IMPORT_NOT_FOUND: no such import") },
});
