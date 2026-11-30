import { z } from "zod";
import {
    addMinistryPersonSchema,
    listMinistryPeopleQuery,
    listPeopleCandidatesQuery,
    ministryPersonRefSchema,
    ministryPersonSchema,
} from "@/features/ministries/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

// Who serves in a Ministry: /people (GET, POST), /people/{personId} (DELETE) and /people-candidates (GET)

export const MinistryPerson = ministryPersonSchema.meta({ id: "MinistryPerson" });
/** Candidate references may carry a visible minor mark; webhook references remain id, name and photo. */
const MinistryPersonRef = ministryPersonRefSchema.meta({ id: "MinistryPersonRef" });
// Documentation only: the English translator isn't needed to describe the shape
const noTranslation = ((key: string) => key) as never;
const AddMinistryPerson = addMinistryPersonSchema(noTranslation).meta({ id: "AddMinistryPerson" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const ministryParams = z.object({
    id: z.string().meta({ description: "The Church's id" }),
    ministryId: z.string().meta({ description: "The Ministry's id" }),
});
const personParams = ministryParams.extend({ personId: z.string().meta({ description: "The Person's id" }) });
const common = { 401: error("Missing or invalid credentials"), 429: error("Rate limit exceeded") };
const notFound = (what = "") =>
    error(
        `CHURCH_NOT_FOUND: the Church is out of the caller's reach (no active Link in it, unless an Instance administrator); MINISTRY_NOT_FOUND: no such Ministry in this Church (or it was deleted)${what}`,
    );
const forbidden = (scope: "read" | "write") =>
    error(
        `Neither one of the Church's administrators nor a leader of this Ministry (\`ministry:manage-people\`), or an API key without the ${scope} scope`,
    );

const DOCS = `Who serves in a Ministry: any active Person of the Church, with or without a login, Guests included; serving gates
nothing (anyone may be scheduled) and leading does not imply serving. Everyone linked to the Church sees who serves by
name and photo. Administrators and Ministry leaders also receive the minor mark, including outside their own Ministries. The Ministry's leaders, the Church's administrators and the Instance administrator also see phone,
e-mail and whether each is active. A Church administrator, or a leader of that Ministry, adds and removes people; a
person serving may leave by removing themselves, never join. Deactivating a Person's Link keeps their marks (out of the
default list, \`filter=inactive\` shows them to who sees contacts); deleting the Ministry ends them all, with no
per-person event.`;

const base = "/api/v1/churches/{id}/ministries/{ministryId}";

registry.registerPath({
    method: "get",
    path: `${base}/people`,
    tags: ["Ministries"],
    summary: "List who serves in a Ministry",
    description: DOCS,
    security: authenticated,
    request: { params: ministryParams, query: listMinistryPeopleQuery },
    responses: {
        200: json(
            "People in alphabetical order (phone, e-mail and active omitted for who may not read them)",
            paginatedSchema(MinistryPerson),
        ),
        400: error("Invalid query"),
        ...common,
        403: error("`filter=inactive` without seeing contacts (`ministry:people-details`), or an API key without the read scope"),
        404: notFound(),
    },
});

registry.registerPath({
    method: "post",
    path: `${base}/people`,
    tags: ["Ministries"],
    summary: "Add a Person to who serves in a Ministry",
    description: `Adds an active Person of the Church (find one with \`people-candidates\`). Adding someone already serving changes
nothing and answers 200. Sends \`ministry.person_added\`. Send an \`Idempotency-Key\` to retry safely.`,
    security: authenticated,
    request: { params: ministryParams, body: { content: { "application/json": { schema: AddMinistryPerson } } } },
    responses: {
        200: json("Already serving: nothing changed", MinistryPersonRef),
        201: json("Person added (name and photo)", MinistryPersonRef),
        400: error("Invalid data (no personId)"),
        ...common,
        403: forbidden("write"),
        404: notFound("; MINISTRY_PERSON_CANDIDATE_NOT_FOUND: the Person has no active Link in the Church"),
    },
});

registry.registerPath({
    method: "delete",
    path: `${base}/people/{personId}`,
    tags: ["Ministries"],
    summary: "Remove a Person from who serves in a Ministry, or leave it",
    description: `Ends the Person's serving mark (inactive Persons included). A caller removing their own Person leaves the Ministry,
which needs no permission. Sends \`ministry.person_removed\`.`,
    security: authenticated,
    request: { params: personParams },
    responses: {
        204: { description: "Serving mark ended" },
        ...common,
        403: forbidden("write"),
        404: notFound("; MINISTRY_PERSON_NOT_FOUND: the Person doesn't serve in this Ministry"),
    },
});

registry.registerPath({
    method: "get",
    path: `${base}/people-candidates`,
    tags: ["Ministries"],
    summary: "Search who may be added to a Ministry",
    description: `The Church's active Persons, with or without a login, not serving in the Ministry yet, in alphabetical order:
Person id, name, photo and the visible minor mark, searched by name (never the e-mail).`,
    security: authenticated,
    request: { params: ministryParams, query: listPeopleCandidatesQuery },
    responses: {
        200: json("Candidates in alphabetical order", paginatedSchema(MinistryPersonRef)),
        400: error("Invalid query"),
        ...common,
        403: forbidden("read"),
        404: notFound(),
    },
});
