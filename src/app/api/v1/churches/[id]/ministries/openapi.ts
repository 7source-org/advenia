import { z } from "zod";
import { MINISTRY_COLORS, MINISTRY_ICONS, createMinistrySchema, listMinistriesQuery, ministrySchema } from "@/features/ministries/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const Ministry = ministrySchema.meta({ id: "Ministry" });
// Documentation only: the English translator isn't needed to describe the shape
const noTranslation = ((key: string) => key) as never;
const CreateMinistry = createMinistrySchema(noTranslation).meta({ id: "CreateMinistry" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const withEtag = {
    ETag: { description: "Version of the Ministry — send it back in If-Match to update safely", schema: { type: "string" as const } },
};
const churchParam = z.object({ id: z.string().meta({ description: "The Church's id" }) });
const common = { 401: error("Missing or invalid credentials"), 429: error("Rate limit exceeded") };
const notFound = (what: string) =>
    error(`CHURCH_NOT_FOUND: the Church is out of the caller's reach (no active Link in it, unless an Instance administrator); ${what}`);

const DOCS = `A Ministry is a group of people in a Church who serve in its Services, such as sound or reception. Everyone with an
active Link in the Church (and an Instance administrator) sees them; only its Church administrators create them.

- \`icon\`: one of ${MINISTRY_ICONS.map((icon) => `\`${icon}\``).join(", ")} ([lucide](https://lucide.dev) names).
- \`color\`: one of ${MINISTRY_COLORS.map((color) => `\`${color}\``).join(", ")} (a palette key, in hue order).`;

const base = "/api/v1/churches/{id}/ministries";

registry.registerPath({
    method: "get",
    path: base,
    tags: ["Ministries"],
    summary: "List the Church's Ministries (alphabetical)",
    description: DOCS,
    security: authenticated,
    request: { params: churchParam, query: listMinistriesQuery },
    responses: {
        200: json("Ministries in alphabetical order", paginatedSchema(Ministry)),
        400: error("Invalid query"),
        ...common,
        403: error("An API key without the required scope"),
        404: notFound("no Ministry is listed"),
    },
});

registry.registerPath({
    method: "post",
    path: base,
    tags: ["Ministries"],
    summary: "Create a Ministry in the Church",
    description: `Without \`icon\`, the Ministry gets \`users\`; without \`color\`, the first colour (in palette order) no other
Ministry of the Church uses, or the first one when all are used. Send an \`Idempotency-Key\` to retry safely.`,
    security: authenticated,
    request: { params: churchParam, body: { content: { "application/json": { schema: CreateMinistry } } } },
    responses: {
        201: { ...json("Ministry created", Ministry), headers: withEtag },
        400: error("Invalid data (name missing or too long, unknown icon or colour)"),
        ...common,
        403: error("Not one of the Church's administrators (`church:manage-ministries`), or an API key without the write scope"),
        404: notFound("nothing was created"),
        409: error("MINISTRY_NAME_TAKEN: another Ministry of the Church has this name (ignoring case and surrounding spaces)"),
    },
});

registry.registerPath({
    method: "get",
    path: `${base}/{ministryId}`,
    tags: ["Ministries"],
    summary: "Get a Ministry of the Church",
    security: authenticated,
    request: { params: churchParam.extend({ ministryId: z.string() }) },
    responses: {
        200: { ...json("Ministry", Ministry), headers: withEtag },
        ...common,
        403: error("An API key without the required scope"),
        404: notFound("or MINISTRY_NOT_FOUND: no such Ministry in this Church (or it was deleted)"),
    },
});
