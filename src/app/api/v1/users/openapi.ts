import { z } from "zod";
import { myPersonSchema, updateProfileSchema } from "@/features/persons/schemas";
import { inviteUserSchema, listUsersQuery, updateUserSchema, userSchema } from "@/features/users/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registerPeopleList, registry } from "@/lib/openapi";

const User = userSchema.meta({ id: "User" });
// Documentation only: the English translator isn't needed to describe the shape
const InviteUser = inviteUserSchema(((key: string) => key) as never).meta({ id: "InviteUser" });
const UpdateUser = updateUserSchema.meta({ id: "UpdateUser" });
const UpdateProfile = updateProfileSchema(((key: string) => key) as never).meta({ id: "UpdateProfile" });
const Me = userSchema
    .extend({
        ...myPersonSchema.shape,
        authenticatedVia: z.enum(["session", "apiKey"]),
        scopes: z.array(z.enum(["read", "write"])),
    })
    .meta({ id: "Me" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const withEtag = {
    ETag: { description: "Version of the resource — send it back in If-Match to update safely", schema: { type: "string" as const } },
};
const idParam = z.object({ id: z.string() });

registerPeopleList(
    {
        method: "get",
        path: "/api/v1/users",
        tags: ["Users"],
        summary: "List the Instance's logins",
        description:
            "Instance-level: every login of the Instance, whatever Churches it belongs to (a Church's own people are `GET /api/v1/churches/{churchId}/persons`). Requires `users:read` (Instance administrators).",
        security: authenticated,
        request: { query: listUsersQuery },
        responses: {
            200: json("Page of users", paginatedSchema(User)),
            401: error("Missing or invalid credentials"),
            403: error("Missing permission or API key scope"),
            429: error("Rate limit exceeded"),
        },
    },
    { summary: "Search the Instance's logins", schema: "SearchUsers", matches: "matches the name or the e-mail" },
);

registry.registerPath({
    method: "post",
    path: "/api/v1/users",
    tags: ["Users"],
    summary: "Invite a login to the Instance",
    description:
        "Creates the account and e-mails a link (valid 7 days) to choose the password; `role: admin` makes them an Instance administrator. Linked to no Church: a Church invites them by registering a Person with their e-mail and sending it an Invitation (`POST /api/v1/churches/{churchId}/persons`). Requires `users:manage` (Instance administrators).",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: InviteUser } } } },
    responses: {
        201: { ...json("Invited user", User), headers: withEtag },
        400: error("Invalid body"),
        401: error("Missing or invalid credentials"),
        403: error("Missing permission or API key scope"),
        409: error("EMAIL_TAKEN: a user with this e-mail already exists"),
        422: error("IDEMPOTENCY_KEY_REUSED: the Idempotency-Key was used with a different request"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/users/{id}",
    tags: ["Users"],
    summary: "Get a user",
    security: authenticated,
    request: { params: idParam },
    responses: {
        200: { ...json("User", User), headers: withEtag },
        401: error("Missing or invalid credentials"),
        403: error("Missing permission"),
        404: error("User not found"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/users/{id}/avatar",
    tags: ["Users"],
    summary: "Profile picture of a user",
    description: "Use the URL in the user's `image` field (it carries a version, so it can be cached).",
    security: authenticated,
    request: { params: idParam },
    responses: {
        200: {
            description: "The image",
            content: Object.fromEntries(
                ["image/png", "image/jpeg", "image/webp"].map((type) => [type, { schema: { type: "string", format: "binary" } }]),
            ),
        },
        401: error("Missing or invalid credentials"),
        403: error("Not your own picture, not users:read, and no active Church shared with the user (both with an active Link)"),
        404: error("User or picture not found (AVATAR_NOT_FOUND)"),
    },
});

registry.registerPath({
    method: "patch",
    path: "/api/v1/users/{id}",
    tags: ["Users"],
    summary: "Name or remove an Instance administrator, or deactivate/reactivate an account",
    description:
        "Instance-level: `role: admin` names an Instance administrator, `role: user` removes them; `active: false` deactivates the account in every Church (a single Church's access is `PATCH /api/v1/churches/{churchId}/users/{userId}`). Only the fields sent change. Send the ETag in `If-Match` to avoid overwriting someone else's change (412 when it changed). Deactivating signs the user out everywhere. Requires `users:manage`.",
    security: authenticated,
    request: {
        params: idParam,
        headers: z.object({ "if-match": z.string().optional() }),
        body: { content: { "application/json": { schema: UpdateUser } } },
    },
    responses: {
        200: { ...json("Updated user", User), headers: withEtag },
        400: error("Invalid body or If-Match"),
        401: error("Missing or invalid credentials"),
        403: error("Missing permission, API key scope, or changing your own account (SELF_CHANGE_NOT_ALLOWED)"),
        404: error("User not found"),
        409: error("LAST_ADMIN: the last active Instance administrator can't be removed or deactivated"),
        412: error("STALE_RESOURCE: the user changed since your If-Match version"),
        422: error("IDEMPOTENCY_KEY_REUSED: the Idempotency-Key was used with a different request"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/me",
    tags: ["Users"],
    summary: "Current user (owner of the session or API key)",
    description:
        "Validate the current session and renew it when due. Send only the session cookie for this flow. Check authenticatedVia is session. Store all Set-Cookie updates before the next request. A pending second factor, expired or revoked session returns 401.",
    security: authenticated,
    responses: {
        200: {
            ...json("Authenticated user", Me),
            headers: { "Set-Cookie": { description: "Session updates when renewal is due", schema: { type: "string" } } },
        },
        403: error("Insufficient API key scope"),
        401: error("Missing or invalid credentials"),
    },
});

registry.registerPath({
    method: "patch",
    path: "/api/v1/me",
    tags: ["Users"],
    summary: "Change your own name, phone and birth date",
    description:
        "Only the fields sent change; null clears the phone or the birth date. A phone typed without its `+` prefix is read as one of the country of the Church you used last. Seen at once in every Church where you have a Link (`person.updated` in each), with no approval. The photo is changed through `/api/v1/me/avatar`, the e-mail through `POST /api/v1/me/email`.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: UpdateProfile } } } },
    responses: {
        200: json("You, updated", Me),
        400: error("Invalid body: PERSON_NAME_REQUIRED, PHONE_INVALID, BIRTH_DATE_INVALID"),
        401: error("Missing or invalid credentials"),
        403: error("API key without the write scope"),
    },
});
