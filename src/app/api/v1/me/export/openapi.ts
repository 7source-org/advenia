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
        "Profile, preferences, API keys (without secrets), sessions, activity and one complete ChurchDataBlock per Link, active or not, including identity, Ministries, published Assignments, Swaps and Handovers, Unavailabilities, consent, Guardian, Invitation, notes, Notifications and field-only audit history. Five exports per minute, shared by the UI and API.",
    security: authenticated,
    responses: {
        200: { description: "The export", content: { "application/json": { schema: AccountExport } } },
        401: error("Missing or invalid credentials"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "delete",
    path: "/api/v1/me",
    idempotency: false,
    tags: ["Users"],
    summary: "Delete the current user's account (right to erasure)",
    description:
        'Irreversible. Only with a signed-in session (not with an API key); send the account e-mail to confirm. Removes every Link of the user\'s Person as removing a Person from a Church does (its serving and leader marks, what the Church kept, the webhook deliveries naming the person), sending `person.removed` (`{ personId, churchId }`, "erase what you hold about this person") to every Church where the user had a Link; then the Person, the avatar and the login go. The audit history stays, without personal data.',
    security: [{ sessionCookie: [] }],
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
