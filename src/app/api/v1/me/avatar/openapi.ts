import { avatarSchema, uploadAvatarSchema } from "@/features/avatars/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "post",
    path: "/api/v1/me/avatar",
    tags: ["Users"],
    summary: "Upload the profile picture of the current user",
    description: "Replaces the current picture. The format is detected from the content (PNG, JPEG or WebP).",
    security: authenticated,
    request: { body: { content: { "multipart/form-data": { schema: uploadAvatarSchema } } } },
    responses: {
        200: { description: "Picture saved", content: { "application/json": { schema: avatarSchema } } },
        400: error("Missing file (FILE_REQUIRED), too large (FILE_TOO_LARGE) or unsupported format (UNSUPPORTED_FILE_TYPE)"),
        401: error("Missing or invalid credentials"),
        403: error("API key without the write scope"),
    },
});

registry.registerPath({
    method: "delete",
    path: "/api/v1/me/avatar",
    tags: ["Users"],
    summary: "Remove the profile picture of the current user",
    security: authenticated,
    responses: {
        204: { description: "Picture removed" },
        401: error("Missing or invalid credentials"),
        403: error("API key without the write scope"),
    },
});
