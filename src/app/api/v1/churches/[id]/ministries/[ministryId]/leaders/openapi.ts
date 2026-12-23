import { z } from "zod";
import {
    listLeaderCandidatesQuery,
    listMinistryLeadersQuery,
    ministryLeaderSchema,
    nameMinistryLeaderSchema,
} from "@/features/ministries/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registerPeopleList, registry } from "@/lib/openapi";

// Leaders of a Ministry: /leaders (GET, POST), /leaders/{personId} (DELETE) and /leader-candidates (GET), with its
// search (POST /leader-candidates/search)

export const MinistryLeader = ministryLeaderSchema.meta({ id: "MinistryLeader" });
// Documentation only: the English translator isn't needed to describe the shape
const noTranslation = ((key: string) => key) as never;
const NameMinistryLeader = nameMinistryLeaderSchema(noTranslation).meta({ id: "NameMinistryLeader" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const ministryParams = z.object({
    id: z.string().meta({ description: "The Church's id" }),
    ministryId: z.string().meta({ description: "The Ministry's id" }),
});
const leaderParams = ministryParams.extend({ personId: z.string().meta({ description: "The leader's Person id" }) });
const common = { 401: error("Missing or invalid credentials"), 429: error("Rate limit exceeded") };
const notFound = (what = "") =>
    error(
        `CHURCH_NOT_FOUND: the Church is out of the caller's reach (no active Link in it, unless an Instance administrator); MINISTRY_NOT_FOUND: no such Ministry in this Church (or it was deleted)${what}`,
    );
const forbidden = error(
    "Neither one of the Church's administrators nor a leader of this Ministry (`ministry:manage-leaders`), or an API key without the write scope",
);

const DOCS = `A Ministry may have several Ministry leaders, chosen among the Persons with a login and an active Link in the Church (its
administrators included). Everyone linked to the Church sees their name and photo, never their e-mail. Administrators and Ministry leaders also receive the minor mark on minors; other readers do not. A Church
administrator, or a leader of that Ministry, names and removes them; leading one Ministry gives nothing on the others.
An Instance administrator reads them, and manages them only once named the Church's administrator. Deactivating a
Person's Link ends its leaderships (reactivating restores none); deleting the Ministry ends them all.`;

const base = "/api/v1/churches/{id}/ministries/{ministryId}";

registry.registerPath({
    method: "get",
    path: `${base}/leaders`,
    tags: ["Ministries"],
    summary: "List a Ministry's leaders (by name)",
    description: DOCS,
    security: authenticated,
    request: { params: ministryParams, query: listMinistryLeadersQuery },
    responses: {
        200: json("Leaders in alphabetical order", paginatedSchema(MinistryLeader)),
        400: error("Invalid query"),
        ...common,
        403: error("An API key without the required scope"),
        404: notFound(),
    },
});

registry.registerPath({
    method: "post",
    path: `${base}/leaders`,
    tags: ["Ministries"],
    summary: "Name a leader of a Ministry",
    description: `Names a Person with a login and an active Link in the Church (find one with \`leader-candidates\`). Naming someone who
already leads the Ministry changes nothing and answers 200 with the leader. Send an \`Idempotency-Key\` to retry safely.`,
    security: authenticated,
    request: { params: ministryParams, body: { content: { "application/json": { schema: NameMinistryLeader } } } },
    responses: {
        200: json("Already leading: nothing changed", MinistryLeader),
        201: json("Leader named", MinistryLeader),
        400: error("Invalid data (no personId)"),
        ...common,
        403: forbidden,
        404: notFound("; LEADER_CANDIDATE_NOT_FOUND: the Person has no active Link in the Church"),
        409: error("PERSON_WITHOUT_LOGIN: only a Person with a login can lead a Ministry"),
    },
});

registry.registerPath({
    method: "delete",
    path: `${base}/leaders/{personId}`,
    tags: ["Ministries"],
    summary: "Remove a leader of a Ministry",
    description: `Ends the Person's leadership of the Ministry; a leader removing themselves steps down, even if that leaves the
Ministry without a leader.`,
    security: authenticated,
    request: { params: leaderParams },
    responses: {
        204: { description: "Leadership ended" },
        ...common,
        403: forbidden,
        404: notFound("; MINISTRY_LEADER_NOT_FOUND: the Person doesn't lead this Ministry"),
    },
});

registerPeopleList(
    {
        method: "get",
        path: `${base}/leader-candidates`,
        tags: ["Ministries"],
        summary: "List who may be named leader of a Ministry",
        description: `The Church's active Persons with a login (its administrators included) not leading the Ministry yet, in alphabetical order:
Person id, name, photo and the visible minor mark.`,
        security: authenticated,
        request: { params: ministryParams, query: listLeaderCandidatesQuery },
        responses: {
            200: json("Candidates in alphabetical order", paginatedSchema(MinistryLeader)),
            ...common,
            403: error(
                "Neither one of the Church's administrators nor a leader of this Ministry (`ministry:manage-leaders`), or an API key without the read scope",
            ),
            404: notFound(),
        },
    },
    {
        summary: "Search who may be named leader of a Ministry",
        schema: "SearchLeaderCandidates",
        matches: "matches the name only, never the e-mail",
    },
);
