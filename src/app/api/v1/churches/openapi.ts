import { z } from "zod";
import {
    churchListItemSchema,
    churchSchema,
    createChurchSchema,
    listChurchesQuery,
    myChurchSchema,
    myChurchesQuery,
} from "@/features/churches/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const Church = churchSchema.meta({ id: "Church" });
const ChurchListItem = churchListItemSchema.meta({ id: "ChurchListItem" });
const MyChurch = myChurchSchema.meta({ id: "MyChurch" });
// Documentation only: the English translator isn't needed to describe the shape
const CreateChurch = createChurchSchema(((key: string) => key) as never).meta({ id: "CreateChurch" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const withEtag = {
    ETag: { description: "Version of the resource — send it back in If-Match to update safely", schema: { type: "string" as const } },
};

registry.registerPath({
    method: "get",
    path: "/api/v1/churches",
    tags: ["Churches"],
    summary: "List Churches",
    description:
        "The Churches the caller can see: every Church (inactive ones too) for an Instance administrator; otherwise the active Churches where the caller has an active Link.",
    security: authenticated,
    request: { query: listChurchesQuery },
    responses: {
        200: json("Page of Churches", paginatedSchema(ChurchListItem)),
        400: error("Invalid query"),
        401: error("Missing or invalid credentials"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/churches",
    tags: ["Churches"],
    summary: "Create a Church",
    description:
        "Instance administrators only (`churches:manage`). `administratorEmail` becomes the first Church administrator: an e-mail that already has a login is linked at once; an unknown one gets a login (named `administratorName`) and an invitation e-mail in the Church's language. The slug becomes the first segment of the Church's pages: 3–63 lowercase letters, digits and single hyphens, never one of the app's own paths.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: CreateChurch } } } },
    responses: {
        201: { ...json("Created Church", Church), headers: withEtag },
        400: error("Invalid body (slug format or reserved slug, unknown country, time zone or language)"),
        401: error("Missing or invalid credentials"),
        403: error("Missing permission or API key scope"),
        409: error("CHURCH_SLUG_TAKEN: another Church already has this slug"),
        429: error("Rate limit exceeded, or too many invitations sent (the first administrator's e-mail had no login)"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}",
    tags: ["Churches"],
    summary: "Get a Church",
    security: authenticated,
    request: { params: z.object({ id: z.string() }) },
    responses: {
        200: { ...json("Church", Church), headers: withEtag },
        401: error("Missing or invalid credentials"),
        404: error("CHURCH_NOT_FOUND: no such Church, or none the caller can see"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/me/churches",
    tags: ["Churches"],
    summary: "The caller's own Churches",
    description:
        "Active Churches where the caller has an active Link, with whether they administer each and when they last opened it (`lastUsedAt`: the most recent is where they land after signing in). An Instance administrator gets only their own too.",
    security: authenticated,
    request: { query: myChurchesQuery },
    responses: {
        200: json("Page of the caller's Churches", paginatedSchema(MyChurch)),
        400: error("Invalid query"),
        401: error("Missing or invalid credentials"),
        429: error("Rate limit exceeded"),
    },
});
