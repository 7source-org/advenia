import { z } from "zod";
import { emailChangeSchema } from "@/features/persons/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

// Documentation only: the English translator isn't needed to describe the shape
const EmailChange = emailChangeSchema(((key: string) => key) as never).meta({ id: "EmailChange" });
const EmailChangePending = z
    .object({ status: z.literal("pending").meta({ description: "The same whether or not the address can be used" }) })
    .meta({ id: "EmailChangePending" });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "post",
    path: "/api/v1/me/email",
    tags: ["Users"],
    summary: "Change your own e-mail",
    description:
        "Only with a signed-in session (not with an API key). A link goes to the current address to confirm; then one goes to the new address, and verifying it completes the change (`person.updated` in every Church where you have a Link). The answer is the same whether or not another account has the address. An address another Person uses in one of your Churches is refused before anything is sent, naming the Church (`details.church`), and checked again when the new address is verified.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: EmailChange } } } },
    responses: {
        202: {
            description: "If the address can be used, a confirmation link was sent",
            content: { "application/json": { schema: EmailChangePending } },
        },
        400: error("Invalid e-mail, or your current one (EMAIL_UNCHANGED)"),
        401: error("Missing or invalid credentials"),
        403: error("Called with an API key (SESSION_REQUIRED)"),
        409: error(
            "EMAIL_TAKEN: another Person of one of your Churches has this e-mail (`details.church` names the Church); EMAIL_NOT_VERIFIED: your current e-mail isn't verified yet, so a link was sent to it: verify it, then ask again",
        ),
        429: error("Too many e-mail change requests"),
    },
});
