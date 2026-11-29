import { accountExportSchema, deleteAccountSchema } from "@/features/account/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const AccountExport = accountExportSchema.meta({ id: "AccountExport" });
// Documentation only: the English translator isn't needed to describe the shape
const DeleteAccount = deleteAccountSchema(((key: string) => key) as never).meta({ id: "DeleteAccount" });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/me/export",
    tags: ["Users"],
    summary: "Export all data about the current user (data portability)",
    description:
        "Profile, preferences, API keys (without secrets), sessions, activity and Links (every Church the user belongs to, with church office, Guest mark and the Ministries they lead and serve in), as a downloadable JSON file.",
    security: authenticated,
    responses: {
        200: { description: "The export", content: { "application/json": { schema: AccountExport } } },
        401: error("Missing or invalid credentials"),
    },
});

registry.registerPath({
    method: "delete",
    path: "/api/v1/me",
    tags: ["Users"],
    summary: "Delete the current user's account (right to erasure)",
    description:
        "Irreversible. Only with a signed-in session (not with an API key); send the account e-mail to confirm. Erases the user's Person with its Links, serving and leader marks, and sends `person.removed` (`{ personId, churchId }`) to every Church where the user had a Link.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: DeleteAccount } } } },
    responses: {
        204: { description: "Account deleted" },
        400: error("E-mail doesn't match the account (EMAIL_CONFIRMATION_MISMATCH)"),
        401: error("Missing or invalid credentials"),
        403: error("Called with an API key (SESSION_REQUIRED)"),
        409: error(
            "The last active admin can't delete their account (LAST_ADMIN), nor the last active administrator of a Church (LAST_CHURCH_ADMINISTRATOR; `details.churches` names those Churches)",
        ),
    },
});
