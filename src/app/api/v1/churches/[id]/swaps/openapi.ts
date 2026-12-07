import type { z } from "zod";
import {
    createSwapSchema,
    listSwapsQuery,
    swapChurchParams,
    swapListSchema,
    swapOptionsQuery,
    swapOptionsSchema,
    swapParams,
    swapRequestDetailSchema,
} from "@/features/swaps/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const path = "/api/v1/churches/{id}/swaps";
const noTranslation = ((key: string) => key) as never;
const CreateSwap = createSwapSchema(noTranslation).meta({ id: "CreateSwap" });
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);

const common = {
    400: error("Invalid parameters, query or request body"),
    401: error("Missing or invalid credentials"),
    403: error("Missing permission, awaiting consent or API key scope"),
    404: error("Church, Assignment or Swap request not found"),
    429: error("Rate limit exceeded"),
};

registry.registerPath({
    method: "get",
    path,
    tags: ["Swaps"],
    summary: "List Swap and Handover requests",
    description:
        "Returns a paginated list of Swap and Handover requests visible to the caller in this Church, filterable by scope (mine, ministry, church), ministryId and status, along with `pendingReceivedCount` and `oversightMinistries` for the leadership Ministry filter. Omits `reason` for the Instance administrator.",
    security: authenticated,
    request: { params: swapChurchParams, query: listSwapsQuery },
    responses: { 200: json("Paginated Swap and Handover requests", swapListSchema), ...common },
});

registry.registerPath({
    method: "post",
    path,
    tags: ["Swaps"],
    summary: "Propose a Swap or Handover",
    description:
        "Creates a Pending Swap (trading two published Assignments in the same Ministry) or Handover (passing one published Assignment to another active Person serving in that Ministry). Validates publishedAt on every involved Schedule (409 SCHEDULE_PUBLICATION_CHANGED when stale), Service window, time zone review, eligibility, collision rules and the one-pending-per-Assignment lock.",
    security: authenticated,
    request: {
        params: swapChurchParams,
        body: { content: { "application/json": { schema: CreateSwap } } },
    },
    responses: {
        201: json("Created Swap or Handover request", swapRequestDetailSchema),
        ...common,
        409: error(
            "Schedule publication changed, Service unavailable or under time zone review, recipient/Assignment ineligible, collision, existing Pending request or Idempotency-Key in use",
        ),
    },
});

registry.registerPath({
    method: "get",
    path: `${path}/options`,
    tags: ["Swaps"],
    summary: "List eligible Swap targets and Handover recipients for an Assignment",
    description:
        "Returns eligible colleague Assignments for a Swap (each carrying the caller's own incoming Conflicts for that Service, excluding the outgoing Assignment) and eligible active Persons serving in that Ministry for a Handover (never carrying Conflict data), plus any blocker on the Assignment itself.",
    security: authenticated,
    request: { params: swapChurchParams, query: swapOptionsQuery },
    responses: { 200: json("Eligible Swap and Handover options", swapOptionsSchema), ...common },
});

registry.registerPath({
    method: "get",
    path: `${path}/{swapId}`,
    tags: ["Swaps"],
    summary: "Read a Swap or Handover request",
    description:
        "Returns the detail of one Swap or Handover request visible to the caller (parties, leaders of that Ministry, Church administrators and Instance administrator). Includes the viewer's own incoming Conflicts (excluding their outgoing Swap Assignment) only when the viewer is the recipient of a Pending request, and omits `reason` for the Instance administrator.",
    security: authenticated,
    request: { params: swapParams },
    responses: { 200: json("Swap or Handover request detail", swapRequestDetailSchema), ...common },
});

registry.registerPath({
    method: "post",
    path: `${path}/{swapId}/accept`,
    tags: ["Swaps"],
    summary: "Accept a Pending Swap or Handover",
    description:
        "Recipient accepts the Pending request, immediately replacing the involved Assignment(s) with Confirmed Assignment(s) under the Church lock, auto-voiding any competing Pending requests that would now collide, and emitting assignment.removed / assignment.added webhooks.",
    security: authenticated,
    request: { params: swapParams },
    responses: {
        200: json("Accepted Swap or Handover request", swapRequestDetailSchema),
        ...common,
        409: error(
            "Request already resolved, Service unavailable or under time zone review, ineligible participant/Assignment, collision or Idempotency-Key in use",
        ),
    },
});

registry.registerPath({
    method: "post",
    path: `${path}/{swapId}/refuse`,
    tags: ["Swaps"],
    summary: "Refuse a Pending Swap or Handover",
    description:
        "Recipient refuses the Pending request with no reason and no webhooks. Remains available while Service hours are under time zone review.",
    security: authenticated,
    request: { params: swapParams },
    responses: {
        200: json("Refused Swap or Handover request", swapRequestDetailSchema),
        ...common,
        409: error("Request already resolved, Church inactive or Idempotency-Key in use"),
    },
});

registry.registerPath({
    method: "post",
    path: `${path}/{swapId}/withdraw`,
    tags: ["Swaps"],
    summary: "Withdraw a Pending Swap or Handover",
    description:
        "Requester withdraws their Pending request before it is answered, with no webhooks. Remains available while Service hours are under time zone review.",
    security: authenticated,
    request: { params: swapParams },
    responses: {
        200: json("Withdrawn Swap or Handover request", swapRequestDetailSchema),
        ...common,
        409: error("Request already resolved, Church inactive or Idempotency-Key in use"),
    },
});
