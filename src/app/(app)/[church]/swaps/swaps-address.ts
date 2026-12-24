import type { SwapKind, SwapScope, SwapStatusFilter } from "@/features/swaps/schemas";

// What the address of Swaps asks for: the composer, or the queue with one request open beside it.

export type SearchParams = Record<string, string | string[] | undefined>;

/** The queue as the address asks for it: nothing here was checked yet. */
export type QueueAddress = { screen: "queue"; request?: string; scope?: string; ministryId?: string; status?: string; page?: string };

export type ComposerAddress = {
    screen: "composer";
    kind: SwapKind;
    /** The person's own Assignment */
    assignmentId?: string;
    /** The colleague's */
    targetAssignmentId?: string;
    /** The Ministry of the colleague's Assignment */
    ministryId?: string;
};

/** A request in the address wins over the composer: it is what a Notification or an e-mail opens. */
export function readAddress(search: SearchParams): QueueAddress | ComposerAddress {
    const text = (name: string) => {
        const value = search[name];
        return typeof value === "string" && value ? value : undefined;
    };
    const assignmentId = text("assignmentId");
    const targetAssignmentId = text("targetAssignmentId");
    const ministryId = text("ministryId");
    if (search.request === undefined && (search.new === "1" || assignmentId || targetAssignmentId)) {
        const kind = !targetAssignmentId && search.kind === "handover" ? "handover" : "swap";
        return { screen: "composer", kind, assignmentId, targetAssignmentId, ministryId };
    }
    return {
        screen: "queue",
        request: text("request"),
        scope: text("scope"),
        ministryId,
        status: text("status"),
        page: text("page"),
    };
}

export type QueueFilters = { scope: SwapScope; ministryId?: string; status: SwapStatusFilter; page: number };

export function queueHref(churchSlug: string, { scope, ministryId, status, page }: QueueFilters, request?: string) {
    const params = new URLSearchParams();
    if (scope !== "mine") params.set("scope", scope);
    if (scope !== "mine" && ministryId) params.set("ministryId", ministryId);
    if (status !== "all") params.set("status", status);
    if (page > 1) params.set("page", String(page));
    if (request) params.set("request", request);
    const query = params.toString();
    return query ? `/${churchSlug}/swaps?${query}` : `/${churchSlug}/swaps`;
}
