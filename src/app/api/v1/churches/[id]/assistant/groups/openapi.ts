import { z } from "zod";
import { groupChange, groupCreate, groupSchema, providerGroupSchema } from "@/features/assistant/schemas";
import { paginatedSchema, paginationQuery } from "@/lib/api/pagination";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

// Registered WhatsApp groups (EvolutionAPI only at launch): a group is its provider identifier in the Church's
// connection, never its name. Its Ministry and operation restrictions only narrow what each sender may do already.

const tags = ["Churches"];
const security = [{ sessionCookie: [] }];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const etag = {
    ETag: { description: "Version of the group: send it back in If-Match to update safely", schema: { type: "string" as const } },
};
const church = z.object({ id: z.string().meta({ description: "The Church's id" }) });
const one = church.extend({ groupId: z.string() });
const common = {
    401: error("Sign-in required"),
    403: error("Not one of the Church's administrators in a signed-in session (`SESSION_REQUIRED` for an API key)"),
    404: error("CHURCH_NOT_FOUND: the Church is out of the caller's reach"),
    429: error("Rate limit exceeded"),
};
const groups = "/api/v1/churches/{id}/assistant/groups";

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/assistant/provider-groups",
    tags,
    summary: "List the WhatsApp groups the Church's connected number takes part in",
    description:
        "As EvolutionAPI lists them now, each with the registered group of the same identifier (`groupId`, null when not registered). A registered group's name follows a rename here.",
    security,
    request: { params: church },
    responses: {
        200: json("The groups", z.object({ data: z.array(providerGroupSchema) })),
        ...common,
        409: error("AI_GROUPS_UNAVAILABLE: the Church does not send WhatsApp through EvolutionAPI"),
        502: error("EVOLUTION_REQUEST_FAILED: EvolutionAPI did not answer"),
    },
});

registry.registerPath({
    method: "get",
    path: groups,
    tags,
    summary: "List the Church's registered WhatsApp groups",
    security,
    request: { params: church, query: paginationQuery },
    responses: {
        200: json(
            "Registered groups, by name, and whether groups can be found and registered now (`available`: the Church sends WhatsApp through EvolutionAPI)",
            paginatedSchema(groupSchema).extend({ available: z.boolean() }),
        ),
        400: error("Invalid query"),
        ...common,
    },
});

registry.registerPath({
    method: "post",
    path: groups,
    tags,
    summary: "Register a WhatsApp group for the Church's assistant",
    description:
        "By its provider identifier, only when the Church's connected number takes part in it. Enabled unless `enabled` is false; empty restrictions allow every Ministry and operation the sender may use.",
    security,
    request: { params: church, body: { content: { "application/json": { schema: groupCreate } } } },
    responses: {
        201: { ...json("The registered group", groupSchema), headers: etag },
        400: error("Invalid group; AI_GROUP_MINISTRY: a Ministry of no Church or of another one"),
        ...common,
        409: error(
            "AI_GROUPS_UNAVAILABLE: the Church does not send WhatsApp through EvolutionAPI; AI_GROUP_NOT_JOINED: the connected number is not in the group; AI_GROUP_REGISTERED: already registered",
        ),
        502: error("EVOLUTION_REQUEST_FAILED: EvolutionAPI did not answer"),
    },
});

registry.registerPath({
    method: "get",
    path: groups + "/{groupId}",
    tags,
    summary: "Read a registered WhatsApp group",
    security,
    request: { params: one },
    responses: {
        200: { ...json("The group", groupSchema), headers: etag },
        ...common,
        404: error("CHURCH_NOT_FOUND or AI_GROUP_NOT_FOUND"),
    },
});

registry.registerPath({
    method: "patch",
    path: groups + "/{groupId}",
    tags,
    summary: "Enable, disable or restrict a registered WhatsApp group",
    description: "Only the fields sent change. A disabled group is answered with silence.",
    security,
    request: {
        params: one,
        headers: z.object({ "If-Match": z.string().optional() }),
        body: { content: { "application/json": { schema: groupChange } } },
    },
    responses: {
        200: { ...json("The group", groupSchema), headers: etag },
        400: error("Invalid change; AI_GROUP_MINISTRY: a Ministry of no Church or of another one"),
        ...common,
        404: error("CHURCH_NOT_FOUND or AI_GROUP_NOT_FOUND"),
        412: error("Stale version (If-Match)"),
    },
});
