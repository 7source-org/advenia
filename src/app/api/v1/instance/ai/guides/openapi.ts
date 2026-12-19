import { guidesStatusSchema } from "@/features/assistant/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const security = [{ sessionCookie: [] }];
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const denied = {
    401: error("Sign-in required"),
    403: error("Instance administrator session required"),
    429: error("Rate limit exceeded"),
};

registry.registerPath({
    method: "get",
    path: "/api/v1/instance/ai/guides",
    tags: ["Instance"],
    summary: "Read the official documentation cache as an Instance administrator",
    description:
        "The installed Advenia release and, per language, the documented release cached from the official documentation site, whether it applies to the installed release (same major.minor; only then is it used), how many guide sections it holds and how the last synchronization went. It synchronizes on activation, after an upgrade, daily and on request; a failed refresh keeps the last copy.",
    security,
    responses: { 200: { description: "Cache status", content: { "application/json": { schema: guidesStatusSchema } } }, ...denied },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/instance/ai/guides/refresh",
    tags: ["Instance"],
    summary: "Refresh the official documentation cache as an Instance administrator",
    description:
        "Queues a synchronization of every language from the official documentation site and answers with the status before it runs. Documentation requests carry no personal or Church data and call no AI model.",
    security,
    responses: {
        202: { description: "Refresh queued; the current status", content: { "application/json": { schema: guidesStatusSchema } } },
        ...denied,
        409: error("A request with this idempotency key is in progress"),
        422: error("The idempotency key was used with different input"),
    },
});
