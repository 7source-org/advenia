import { privacyNoticeQuery } from "@/features/privacy/schemas";
import { z } from "zod";
import { acceptInvitationSchema, invitationAcceptanceSchema, invitationDetailsSchema } from "@/features/persons/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

// Documentation only: the English translator isn't needed to describe the shape
const noTranslation = ((key: string) => key) as never;
const AcceptInvitation = acceptInvitationSchema(noTranslation).meta({ id: "AcceptInvitation" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const tokenParam = z.object({ token: z.string().meta({ description: "The token at the end of the invitation e-mail's link" }) });

const DOCS = `A Church's administrators invite a Person without a login to Advenia; the e-mail's link
(\`/invitation/<token>\`) carries a token, and the token alone is the proof: no session is needed. Unknown, used,
replaced (resent), cancelled or declined tokens are \`404 INVITATION_NOT_FOUND\`; one past its expiry (7 days) is \`409
INVITATION_EXPIRED\`.`;

const NO_API_KEY = `Never with an API key, whoever's it is (\`403 SESSION_REQUIRED\`): the invitee acts, not an integration.`;

const common = {
    404: error("INVITATION_NOT_FOUND: unknown, used, resent, cancelled or declined"),
    409: error("INVITATION_EXPIRED: past its expiry"),
    429: error("Rate limit exceeded"),
};

registry.registerPath({
    method: "get",
    path: "/api/v1/invitations/{token}",
    tags: ["Invitations"],
    summary: "Read an Invitation by its link's token",
    description: `${DOCS}

What the invitation page shows: the Church, who invited, the invitee as the Church registered them, whether their
e-mail already has a login (which decides how accepting goes) and when the link expires. Includes the current Privacy notice (null before publication), Data protection contact and minor mark.`,
    security: [],
    request: { params: tokenParam, query: privacyNoticeQuery },
    responses: { 200: json("The Invitation", invitationDetailsSchema), ...common },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/invitations/{token}/accept",
    tags: ["Invitations"],
    summary: "Accept an Invitation, creating the login or merging into an existing one",
    description: `${DOCS} ${NO_API_KEY}

When the e-mail has no login, \`password\` (8 to 128 characters) creates it from what the Church registered: name,
e-mail (verified), photo as its avatar and language (the Church's default when none). The Person keeps its id
(\`person.updated\` is sent to the Church's webhooks) and "as Church administrator" is applied. The answer is a signed-in
session, as Better Auth's sign-in gives it: its token in the body (a native app sends it as its session) and its cookie
on the response (a browser).

When the e-mail already has a login, that login accepts from its own session (\`403 INVITATION_SIGN_IN_REQUIRED\` with
no session or another login's; \`password\` is ignored). The Church's Person merges into the login's: the login's
identity wins every field (phone and birth date included), the Church keeps what it recorded (church office, notes,
the Guest mark, Ministries) and "as Church administrator" is applied. \`person.created\` is sent with
\`mergedFromPersonId\`, the replaced Person id, which is not found from then on. The caller's session stays: \`token\` is
null. A login already linked to the Church is never merged: the Invitation is cancelled (\`409 CHURCH_LOGIN_EXISTS\`).

Accepting records consent with channel invitation once a notice exists, except for minors and already-given consent. Send the notice version and language read in consent; a changed notice returns CONSENT_NOTICE_CHANGED.

Refused while the Church is inactive (\`409 CHURCH_INACTIVE\`).`,
    security: [],
    request: { params: tokenParam, body: { content: { "application/json": { schema: AcceptInvitation } } } },
    responses: {
        200: json("Accepted: signed in, or merged into the caller's login", invitationAcceptanceSchema),
        401: error("An API key that isn't valid"),
        400: error("Invalid body, PASSWORD_REQUIRED, PASSWORD_TOO_SHORT or PASSWORD_TOO_LONG"),
        403: error("SESSION_REQUIRED: called with an API key; INVITATION_SIGN_IN_REQUIRED: the e-mail has a login, not the caller's"),
        ...common,
        409: error(
            "CONSENT_NOTICE_CHANGED: read the current notice again; INVITATION_EXPIRED: past its expiry; CHURCH_INACTIVE: the Church is inactive; CHURCH_LOGIN_EXISTS: the login is already linked to the Church (the Invitation is cancelled)",
        ),
        429: error("Rate limit exceeded, or too many attempts on this link (10 per 15 minutes)"),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/invitations/{token}/decline",
    tags: ["Invitations"],
    summary: "Decline an Invitation",
    description: `${DOCS} ${NO_API_KEY}

The Invitation is marked declined: its link stops working and the Church's administrators see it as declined (they may
resend it). Allowed even while the Church is inactive.`,
    security: [],
    request: { params: tokenParam },
    responses: {
        204: { description: "Declined" },
        401: error("An API key that isn't valid"),
        403: error("SESSION_REQUIRED: called with an API key"),
        ...common,
    },
});
