import { z } from "zod";
import { uploadQuery, uploadSchema } from "@/features/uploads/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const idParam = z.object({ id: z.string() });
const common = { 401: error("Missing or invalid credentials"), 404: error("Upload not found (or not yours)") };

registry.registerPath({
    method: "post",
    path: "/api/v1/uploads",
    idempotency: false,
    tags: ["Uploads"],
    summary: "Upload a file",
    description: `Send the file as the raw request body with its \`Content-Type\` (e.g.
\`curl --data-binary @report.pdf -H "Content-Type: application/pdf" ".../api/v1/uploads?fileName=report.pdf"\`).
Up to STORAGE_MAX_FILE_SIZE_MB. The app stores it in private storage; uploads not attached to anything by the app are
deleted after 24 hours. With \`purpose=churchImport\`, for the file of a Church import: only the Instance administrator from
a signed-in session, up to CHURCH_IMPORT_MAX_FILE_SIZE_MB. \`Idempotency-Key\` is not supported here (a retry creates another temporary upload).`,
    security: authenticated,
    request: {
        query: uploadQuery,
        body: { content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
    },
    responses: {
        201: json("Stored upload", uploadSchema),
        400: error("Empty body (FILE_REQUIRED), a request cancelled halfway (UPLOAD_CANCELLED: nothing is kept) or invalid file name"),
        401: error("Missing or invalid credentials"),
        403: error("`purpose=churchImport` by anyone but the Instance administrator, or with an API key (SESSION_REQUIRED)"),
        413: error("File larger than STORAGE_MAX_FILE_SIZE_MB, or CHURCH_IMPORT_MAX_FILE_SIZE_MB for a Church import (FILE_TOO_LARGE)"),
        429: error("Too many uploads"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/uploads/{id}",
    tags: ["Uploads"],
    summary: "Get an upload",
    security: authenticated,
    request: { params: idParam },
    responses: { 200: json("Upload", uploadSchema), ...common },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/uploads/{id}/download",
    tags: ["Uploads"],
    summary: "Download the file",
    description: "Streamed by the application from private storage, always as an attachment.",
    security: authenticated,
    request: { params: idParam },
    responses: {
        200: { description: "The file", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
        ...common,
    },
});

registry.registerPath({
    method: "delete",
    path: "/api/v1/uploads/{id}",
    tags: ["Uploads"],
    summary: "Delete an upload and its file",
    security: authenticated,
    request: { params: idParam },
    responses: { 204: { description: "Deleted" }, ...common },
});
