import { z } from "zod";
import { Ministry } from "@/app/api/v1/churches/[id]/ministries/openapi";
import { MINISTRY_CATALOG_KEYS, addFromMinistryCatalogSchema, ministryCatalogEntrySchema } from "@/features/ministries/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const MinistryCatalogEntry = ministryCatalogEntrySchema.meta({ id: "MinistryCatalogEntry" });
// Documentation only: the English translator isn't needed to describe the shape
const AddFromMinistryCatalog = addFromMinistryCatalogSchema(((key: string) => key) as never).meta({ id: "AddFromMinistryCatalog" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const churchParam = z.object({ id: z.string().meta({ description: "The Church's id" }) });
const common = { 401: error("Missing or invalid credentials"), 429: error("Rate limit exceeded") };
const notFound = error(
    "CHURCH_NOT_FOUND: the Church is out of the caller's reach (no active Link in it, unless an Instance administrator)",
);

const DOCS = `The eight default Ministries (${MINISTRY_CATALOG_KEYS.map((key) => `\`${key}\``).join(", ")}), each with its own
icon and colour, named in the Church's **current** default language. An entry is \`available\` when no Ministry of the
Church has its name in that language (ignoring case and surrounding spaces): renaming or deleting a default Ministry
makes its entry available again. Once added, a default Ministry is an ordinary Ministry: nothing marks where it came from.`;

const path = "/api/v1/churches/{id}/ministry-catalog";

registry.registerPath({
    method: "get",
    path,
    tags: ["Ministries"],
    summary: "Read the catalogue of default Ministries",
    description: DOCS,
    security: authenticated,
    request: { params: churchParam },
    responses: {
        200: json("The eight entries, in catalogue order", z.object({ data: z.array(MinistryCatalogEntry) })),
        ...common,
        403: error("An API key without the required scope"),
        404: notFound,
    },
});

registry.registerPath({
    method: "post",
    path,
    tags: ["Ministries"],
    summary: "Add default Ministries to the Church",
    description: `${DOCS}

Each key is added once, in catalogue order, with no description; each new Ministry is sent as \`ministry.created\`.
Either all the entries sent are added or none. Send an \`Idempotency-Key\` to retry safely.`,
    security: authenticated,
    request: { params: churchParam, body: { content: { "application/json": { schema: AddFromMinistryCatalog } } } },
    responses: {
        201: json("The Ministries added, in catalogue order", z.object({ data: z.array(Ministry) })),
        400: error("Invalid data (no key, or an unknown key)"),
        ...common,
        403: error("Not one of the Church's administrators (`church:manage-ministries`), or an API key without the write scope"),
        404: notFound,
        409: error("MINISTRY_CATALOG_ENTRY_UNAVAILABLE: a Ministry of the Church already has the name of an entry sent"),
    },
});
