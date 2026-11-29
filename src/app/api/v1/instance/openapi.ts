import { instanceSchema } from "@/features/instance/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

registry.registerPath({
    method: "get",
    path: "/api/v1/instance",
    tags: ["Instance"],
    summary: "Which Instance this is",
    description: `Public, no authentication: what a client (the native app) reads from the address a person typed, before
anyone signs in. The Instance's name, the Advenia logo it serves, the Advenia version and the API versions it serves (to warn when the
Instance is too old for the app) and the sign-in methods enabled: e-mail and password, whether anyone may create a
login (\`signUp\`; false = only through an Invitation) and the social providers configured.`,
    security: [],
    responses: {
        200: { description: "The Instance", content: { "application/json": { schema: instanceSchema } } },
        401: { description: "An API key that isn't valid", content: { "application/json": { schema: ErrorResponseSchema } } },
        429: { description: "Rate limit exceeded", content: { "application/json": { schema: ErrorResponseSchema } } },
    },
});
