import { z } from "zod";
import { createPositionSchema, listPositionsQuery, positionSchema, updatePositionSchema } from "@/features/positions/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const Position = positionSchema.meta({ id: "Position" });
const noTranslation = ((key: string) => key) as never;
const CreatePosition = createPositionSchema(noTranslation).meta({ id: "CreatePosition" });
const UpdatePosition = updatePositionSchema(noTranslation).meta({ id: "UpdatePosition" });
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const response = (description: string) => ({
    ...json(description, Position),
    headers: { ETag: { description: "Send back in If-Match to edit safely", schema: { type: "string" as const } } },
});
const conflicts = {
    409: error("Another active Position has the same name, the Position is archived, or the Idempotency-Key is already in use"),
};
const common = {
    401: error("Missing or invalid credentials"),
    403: error("Missing Church or Ministry permission, or API key scope"),
    404: error("The Church, Ministry or Position is out of reach"),
    429: error("Rate limit exceeded"),
};
const headers = z.object({ "If-Match": z.string().optional() });
const path = "/api/v1/churches/{id}/ministries/{ministryId}/positions";
const params = z.object({ id: z.string(), ministryId: z.string() });
const item = { path: `${path}/{positionId}`, params: params.extend({ positionId: z.string() }) };

registry.registerPath({
    method: "get",
    path,
    tags: ["Ministries"],
    summary: "List available Positions for a Ministry",
    description:
        "The list contains active explicit Positions, or the Ministry's implicit Position (default coverage 1) when none are active.",
    security: authenticated,
    request: { params, query: listPositionsQuery },
    responses: { 200: json("Available Positions", paginatedSchema(Position)), 400: error("Invalid query"), ...common },
});

registry.registerPath({
    method: "post",
    path,
    tags: ["Ministries"],
    summary: "Create an explicit Position",
    description:
        "Its Church administrators and its own leaders can create Positions. Names are unique among active Positions in the Ministry after trimming and ignoring case. Send an Idempotency-Key to retry safely.",
    security: authenticated,
    request: { params, body: { content: { "application/json": { schema: CreatePosition } } } },
    responses: { 201: response("Position created"), 400: error("Invalid name or default coverage"), ...common, ...conflicts },
});

registry.registerPath({
    method: "get",
    path: item.path,
    tags: ["Ministries"],
    summary: "Read a Position by its identity",
    description:
        "An archived Position keeps its identity and name. The implicit Position remains addressable while explicit choices are active.",
    security: authenticated,
    request: { params: item.params },
    responses: { 200: response("Position"), ...common },
});

registry.registerPath({
    method: "patch",
    path: item.path,
    tags: ["Ministries"],
    summary: "Update an active explicit Position",
    description: "A Church administrator or the Ministry's own leader can update its name or default coverage.",
    security: authenticated,
    request: { params: item.params, headers, body: { content: { "application/json": { schema: UpdatePosition } } } },
    responses: {
        200: response("Position updated"),
        400: error("Invalid name, default coverage or If-Match"),
        ...common,
        ...conflicts,
        412: error("The Position changed since the ETag sent in If-Match"),
    },
});

registry.registerPath({
    method: "post",
    path: `${item.path}/archive`,
    tags: ["Ministries"],
    summary: "Archive an explicit Position",
    description:
        "A Church administrator or the Ministry's own leader can archive it. Archiving frees its name and restores the implicit choice if it was the last active Position.",
    security: authenticated,
    request: { params: item.params, headers },
    responses: {
        200: response("Position archived"),
        400: error("Invalid If-Match"),
        ...common,
        409: error("The Idempotency-Key is already in use"),
        412: error("The Position changed since the ETag sent in If-Match"),
    },
});
